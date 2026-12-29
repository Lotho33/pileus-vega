// ← on the first key of a row goes to its last one: Vega ignores the
// nextFocusLeft that says so (→ from the last to the first works by itself).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockKeys = new Set<(e: {eventType: string; eventKeyAction?: number}) => void>();
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const R = require('react');
  const over: Record<string, unknown> = {
    useTVEventHandler: (fn: never) => {
      const live = R.useRef(fn);
      live.current = fn;
      R.useEffect(() => {
        const f = (e: {eventType: string; eventKeyAction?: number}) => (live.current as Function)(e);
        mockKeys.add(f);
        return () => void mockKeys.delete(f);
      }, []);
    },
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});
const mockAsked: unknown[] = [];
jest.mock('../src/core/focus', () => ({
  focusSoon: () => () => {},
  requestFocus: (v: any) => mockAsked.push(typeof v === 'string' ? v : v?.props?.accessibilityLabel ?? String(v)),
}));

import {OnScreenKeyboard} from '../src/components/OnScreenKeyboard';

const left = (eventKeyAction = 0) => act(() => mockKeys.forEach(f => f({eventType: 'left', eventKeyAction})));

test('← al bordo sinistro va all’ultimo tasto, una volta sola per pressione', () => {
  const real = Date.now;
  let now = 0;
  jest.spyOn(Date, 'now').mockImplementation(() => real() + now);
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<OnScreenKeyboard value="" onChange={() => {}} layout="search" width={900} />, {
      createNodeMock: e => (e.props as {accessibilityLabel?: string}).accessibilityLabel ?? 'x',
    });
  });
  const key = (label: string) =>
    r.root.findAll(n => n.props.accessibilityLabel === label && n.props.onFocus && n.props.onBlur)[0].props;
  const go = (from: string | null, to: string) =>
    act(() => {
      if (from) {
        key(from).onBlur();
      }
      key(to).onFocus();
    });
  go(null, 'B');
  now += 500;
  left();
  expect(mockAsked).toEqual([]);
  // The ← that came from «B», heard once the focus is already on «A».
  go('B', 'A');
  now += 20;
  left();
  left(1);
  expect(mockAsked).toEqual([]);
  now += 500;
  left(1);
  expect(mockAsked).toEqual([]);
  left();
  expect(mockAsked).toEqual(['G']);
  // «Spazio» is alone in its row; out of the keyboard, nothing.
  mockAsked.length = 0;
  go('A', 'Spazio');
  now += 500;
  left();
  act(() => key('Spazio').onBlur());
  left();
  expect(mockAsked).toEqual([]);
  act(() => r.unmount());
  jest.restoreAllMocks();
});
