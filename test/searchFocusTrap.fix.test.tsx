import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// The search screen must seal itself against the D-pad. Vega's engine (and
// web/spatial.ts's findNext) picks the nearest focusable view in the pressed
// direction over the whole window: with a bare root View, ↓ from the last
// keyboard row leaves the screen and lands on a PluginHome card mounted under
// it — a card that traps ↑/↓/→ back (CarouselRow's trapVertical/trapFocusRight)
// while PluginHome ignores those keys because it is inactive. The remote then
// looks frozen; only Back gets out. Settings, My List, Calendar, Details and
// the player all seal their root, the search screen was the only one that
// didn't.

const mockSearch = jest.fn(async () => ({items: [], hasMore: false}));
const mockGetSearchFilters = jest.fn(async () => []);
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {
    search: () => mockSearch(),
    getSearchFilters: () => mockGetSearchFilters(),
  },
}));

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const R = require('react');
  // The guide has to stay recognisable in the tree: the engines walk the
  // focused view's ancestors looking for the one that traps the direction.
  const FocusGuide = (props: Record<string, unknown>) =>
    R.createElement(actual.View, {...props, testID: 'focus-guide'});
  const over: Record<string, unknown> = {
    TVFocusGuideView: FocusGuide,
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {SearchScreen} from '../src/search/SearchScreen';
import {PluginInfo} from '../src/gen/media';

const PLUGIN = PluginInfo.fromPartial({pluginId: 'plg', name: 'Plug'});

type Instance = TestRenderer.ReactTestInstance;

function walk(n: Instance, fn: (n: Instance, parent: Instance | null) => void, parent: Instance | null = null) {
  fn(n, parent);
  n.children.forEach(c => {
    if (typeof c !== 'string') {
      walk(c, fn, n);
    }
  });
}

function contains(guide: Instance, target: Instance): boolean {
  let found = false;
  walk(guide, n => {
    if (n === target) {
      found = true;
    }
  });
  return found;
}

let r!: TestRenderer.ReactTestRenderer;

describe('search: the screen seals itself against the D-pad', () => {
  beforeEach(async () => {
    await act(async () => {
      r = TestRenderer.create(
        <SearchScreen plugin={PLUGIN} initialQuery="" covered={false} onClose={() => {}} onOpenItem={() => {}} />,
      );
    });
  });
  afterEach(async () => {
    await act(async () => {
      r.unmount();
    });
  });

  it('keeps ↓ from the keyboard inside the screen instead of onto the home row below', () => {
    const guides: Instance[] = [];
    let space: Instance | null = null;
    walk(r.root, n => {
      if (n.props?.testID === 'focus-guide') {
        guides.push(n);
      }
      if (!space && n.props?.accessibilityLabel === 'Spazio') {
        space = n;
      }
    });

    // The keyboard is on screen: the state where ↓ has nothing below it.
    expect(space).not.toBeNull();

    // The innermost guide around the Space key is the one the engines consult
    // for ↓: it must exist (otherwise focus leaves the screen) and it must be
    // the screen's own root, sealing all four directions like the other screens.
    const sealing = guides.filter(g => contains(g, space!) && g.props?.trapFocusDown === true);
    expect(sealing.length).toBeGreaterThan(0);
    const root = sealing[0];
    expect(root.props.trapFocusUp).toBe(true);
    expect(root.props.trapFocusLeft).toBe(true);
    expect(root.props.trapFocusRight).toBe(true);
    // It is the whole screen, not a small box: every focusable of the screen
    // stays inside it.
    const outside: string[] = [];
    walk(r.root, n => {
      if (typeof n.props?.accessibilityLabel === 'string' && !contains(root, n)) {
        outside.push(n.props.accessibilityLabel);
      }
    });
    expect(outside).toEqual([]);
  });
});