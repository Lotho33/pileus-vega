// Regression: kepler registers the TV listener inside
// useEffect(..., [handleEvent]) (Libraries/TV/useTVEventHandler.js), so a
// handler written inline is a new function on every render and the native
// subscription is torn down and put back up on every redraw of the component
// (two TurboModule calls per render, on the JS thread of a Fire TV, exactly
// while the user is pressing keys). The screens below hand the hook a handler
// held in a ref through a no-deps useCallback, as player/PlayerScreen and
// details/SeriesLayout already do.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

/** What the real hook does: register on mount, re-register on a new identity. */
const mockTV = {added: 0, removed: 0, live: [] as ((evt: any) => void)[]};

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const R = require('react');
  const noop = () => {};
  const overrides: Record<string, unknown> = {
    TVFocusGuideView: (props: any) => R.createElement(actual.View, props),
    useTVEventHandler: (h: any) => {
      R.useEffect(() => {
        mockTV.added += 1;
        mockTV.live.push(h);
        return () => {
          mockTV.removed += 1;
          mockTV.live.splice(mockTV.live.indexOf(h), 1);
        };
      }, [h]);
    },
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: noop})}),
  };
  return new Proxy(actual, {
    get(target, prop) {
      const key = prop as string;
      return key in overrides ? overrides[key] : Reflect.get(target, key);
    },
  });
});

// No motion: the popup's PopIn would leave an Animated timer running past the
// test (kepler's jest setup has no way to stop it).
jest.mock('../src/core/motion', () => ({
  ...jest.requireActual('../src/core/motion'),
  motionOn: () => false,
}));

import {ContextMenu} from '../src/components/ContextMenu';
import {StepperRow} from '../src/settings/ui';

const noop = () => {};

/** One remote key: kepler broadcasts it to every registered handler. */
function sendKey(evt: {eventType: string; eventKeyAction?: number}) {
  act(() => {
    for (const h of [...mockTV.live]) {
      h(evt);
    }
  });
}

/** The row's onFocus, as the native engine fires it when it takes focus. */
function focusRow(r: TestRenderer.ReactTestRenderer) {
  const row = r.root.findAll(n => typeof n.props.onFocus === 'function')[0];
  act(() => {
    row.props.onFocus();
  });
}

beforeEach(() => {
  mockTV.added = 0;
  mockTV.removed = 0;
  mockTV.live = [];
});

test('ContextMenu: a redraw behind the open menu keeps one TV listener', () => {
  let root!: TestRenderer.ReactTestRenderer;
  act(() => {
    root = TestRenderer.create(
      <ContextMenu title="Card" actions={[{icon: 'play', label: 'Riproduci', onPress: noop}]} onClose={noop} />,
    );
  });
  expect(mockTV.added).toBe(1);
  expect(mockTV.removed).toBe(0);

  // What happens while the menu stays open: the row behind it redraws, so the
  // menu gets new props (a fresh actions array, like a data refresh).
  for (let i = 0; i < 5; i++) {
    act(() => {
      root.update(
        <ContextMenu
          title={`Card ${i}`}
          actions={[{icon: 'play', label: 'Riproduci', onPress: noop}]}
          onClose={noop}
        />,
      );
    });
  }
  expect(mockTV.added).toBe(1);
  expect(mockTV.removed).toBe(0);
  expect(mockTV.live).toHaveLength(1);
});

test('ContextMenu: the opening OK still arms the rows after those redraws', () => {
  let closed = 0;
  let root!: TestRenderer.ReactTestRenderer;
  const onPress = jest.fn();
  act(() => {
    root = TestRenderer.create(
      <ContextMenu
        title="Card"
        actions={[{icon: 'play', label: 'Riproduci', onPress}]}
        onClose={() => {
          closed += 1;
        }}
      />,
    );
  });
  for (let i = 0; i < 3; i++) {
    act(() => {
      root.update(
        <ContextMenu title={`Card ${i}`} actions={[{icon: 'play', label: 'Riproduci', onPress}]} onClose={noop} />,
      );
    });
  }
  // The OK that opened the menu goes down and up: its own release is dropped,
  // the next one counts (the menu's held/released phase).
  sendKey({eventType: 'enter', eventKeyAction: 0});
  sendKey({eventType: 'enter', eventKeyAction: 1});
  sendKey({eventType: 'enter', eventKeyAction: 0});
  const row = root.root.findAll(
    n => typeof n.props.onPress === 'function' && n.props.accessibilityLabel === 'Riproduci',
  )[0];
  act(() => {
    row.props.onPress();
  });
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(closed).toBe(0);
});

test('StepperRow: a redraw keeps one TV listener and the current onStep', () => {
  const first = jest.fn();
  const second = jest.fn();
  let root!: TestRenderer.ReactTestRenderer;
  act(() => {
    root = TestRenderer.create(<StepperRow label="Sottotitoli" value="Italiano" onStep={first} />);
  });
  expect(mockTV.added).toBe(1);
  focusRow(root);
  act(() => {
    root.update(<StepperRow label="Sottotitoli" value="Italiano" onStep={second} />);
  });
  expect(mockTV.added).toBe(1);
  expect(mockTV.removed).toBe(0);

  sendKey({eventType: 'left', eventKeyAction: 0});
  // The handler must still see the onStep of the latest render, not the first.
  expect(second).toHaveBeenCalledTimes(1);
  expect(first).not.toHaveBeenCalled();
});
