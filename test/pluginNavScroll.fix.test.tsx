// Regression for the side menu (home/PluginNav): the panel is as tall as the
// screen and the rows keep their own height, so with more plugins than fit the
// rows past the panel's bottom edge drew outside it — still focusable, and
// with nothing to bring them back (no scroll, focus trapped inside).
import React from 'react';
import {ScrollView} from 'react-native';
import {act, create} from 'react-test-renderer';
import type {ReactTestInstance, ReactTestRenderer} from 'react-test-renderer';
import {PluginNav} from '../src/home/PluginNav';
import {computeLayout} from '../src/home/layout';
import type {PluginInfo} from '../src/gen/media';

// AsyncStorage: test/setup.js already stands in for it in memory.
jest.mock('@amazon-devices/react-native-svg', () => ({SvgXml: () => null}));
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  return new Proxy(actual, {get: (t, k) => (k === 'TVFocusGuideView' ? actual.View : Reflect.get(t, k))});
});
jest.mock('../src/core/api', () => ({mycelium: {origin: 'http://nav.test'}}));
// The rows' focus tint and the panel's slide are Animated: nothing to drive
// here, and their callbacks outlive the test.
jest.mock('../src/core/motion', () => ({motionOn: () => false}));
jest.mock('../src/components/Motion', () => ({
  FOCUS_MS: 150,
  useFocusScale: () => 1,
  useInOut: () => ({interpolate: () => 0}),
}));

const L = computeLayout(1920, 1080);
/** The panel's room for the rows at 1080p: brand, 3 actions, divider, padding. */
const VIEW_H = 638;
/** One row's own height in 1080p px (icon 42.5 + padding 40 + margins 8). */
const ROW_H = 90.5;

const ACTIONS = [
  {label: 'La mia lista', icon: 'bookmark' as const, onPress: () => {}},
  {label: 'Calendario', icon: 'calendar' as const, onPress: () => {}},
  {label: 'Impostazioni', icon: 'settings' as const, onPress: () => {}},
];

function pluginList(n: number): PluginInfo[] {
  return Array.from({length: n}, (_, i) => ({
    pluginId: `p${i}`,
    name: `Plugin ${i}`,
    version: '1.0',
    isReady: true,
    capabilities: [],
    catalogs: [],
    statusLabel: '',
    statusDetail: '',
    needsConfig: false,
    reachable: true,
    lastOkUnix: 0,
  }));
}

function render(plugins: PluginInfo[], selected: number, covered = false) {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(
      <PluginNav
        plugins={plugins}
        selected={selected}
        L={L}
        actions={ACTIONS}
        onSelect={() => {}}
        covered={covered}
        instant
      />,
    );
  });
  return tree!;
}

/**
 * The panel's viewport and the rows' total height, as the device reports
 * them, and a stub for the scroll it performs.
 */
function stubScroll(tree: ReactTestRenderer, count: number) {
  const view = tree.root.findAllByType(ScrollView)[0];
  if (!view) {
    throw new Error('the plugin list is not a ScrollView: nothing scrolls its rows');
  }
  const scrollTo = jest.fn();
  (view.instance as {scrollTo: (o: {y: number; animated: boolean}) => void}).scrollTo = scrollTo;
  act(() => {
    view.props.onLayout?.({nativeEvent: {layout: {width: L.navW, height: VIEW_H}}});
    view.props.onContentSizeChange?.(L.navW, count * ROW_H);
  });
  return scrollTo;
}

function row(tree: ReactTestRenderer, label: string): ReactTestInstance {
  const found = tree.root.findAll(n => n.props.accessibilityLabel === label)[0];
  if (!found) {
    throw new Error(`no row labelled ${label}`);
  }
  return found;
}

beforeEach(() => {
  jest.useFakeTimers();
  (globalThis as {fetch?: unknown}).fetch = jest.fn(async () => {
    throw new Error('no network in the test');
  });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('PluginNav list', () => {
  it('scrolls a row past the panel edge into view when it gets focus', () => {
    const plugins = pluginList(12);
    const tree = render(plugins, 0);
    const scrollTo = stubScroll(tree, plugins.length);
    act(() => {
      row(tree, 'Plugin 11').props.onFocus();
    });
    // The last row's bottom (12 × 90.5) has to come back inside the viewport.
    expect(scrollTo).toHaveBeenLastCalledWith({y: 12 * ROW_H - VIEW_H, animated: true});
  });

  it('shows the selected plugin when the panel opens', () => {
    const plugins = pluginList(12);
    const tree = render(plugins, 9, true);
    const scrollTo = stubScroll(tree, plugins.length);
    act(() => {
      tree.update(
        <PluginNav
          plugins={plugins}
          selected={9}
          L={L}
          actions={ACTIONS}
          onSelect={() => {}}
          instant
        />,
      );
    });
    // Row 9's bottom, clear of the 52 px strip that says the list goes on.
    expect(scrollTo).toHaveBeenLastCalledWith({y: 10 * ROW_H - VIEW_H + 52, animated: false});
  });

  it('leaves the list where it is when every row fits', () => {
    const plugins = pluginList(3);
    const tree = render(plugins, 0);
    const scrollTo = stubScroll(tree, plugins.length);
    act(() => {
      row(tree, 'Plugin 2').props.onFocus();
    });
    expect(scrollTo).not.toHaveBeenCalled();
  });
});