// A failed page-1 search must not wipe the results already on screen: the
// user is still typing (the debounce fires on every letter) and a transient
// plugin error would send them back to "Ricerca non riuscita" with nothing
// left to refine.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockSearch = jest.fn();
jest.mock('../src/core/api', () => ({
  mycelium: {
    search: (pluginId: string, q: string, page: number, filters: Record<string, string>) =>
      mockSearch(pluginId, q, page, filters),
    getSearchFilters: async () => [],
  },
}));
// react-native is this module under jest (moduleNameMapper): keep it whole,
// only the TV hooks and the window change.
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {SearchScreen} from '../src/search/SearchScreen';
import type {PluginInfo} from '../src/gen/media';

const plugin = {pluginId: 'p1', name: 'Mycelium'} as unknown as PluginInfo;

const items = (prefix: string, n = 20) =>
  Array.from({length: n}, (_, i) => ({id: `${prefix}-${i}`, title: `${prefix} ${i}`, mediaType: 1}));

const ok = (prefix: string) => ({items: items(prefix), hasMore: false});

/** Every rendered card title (a card's Pressable carries its title). */
function titles(r: TestRenderer.ReactTestRenderer): string[] {
  const out: string[] = [];
  r.root.findAll(
    n => typeof n.props.accessibilityLabel === 'string' && /^sw \d+$/.test(n.props.accessibilityLabel),
  ).forEach(n => out.push(n.props.accessibilityLabel));
  return out;
}

function keyboard(r: TestRenderer.ReactTestRenderer) {
  return r.root.find(n => n.props.layout === 'search' && typeof n.props.onChange === 'function');
}

async function flush(ms = 0) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

describe('a failed refined search keeps the results on screen', () => {
  beforeEach(() => {
    mockSearch.mockReset();
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('keeps the previous page when the new page-1 request fails', async () => {
    mockSearch.mockImplementation(async (_id: string, q: string) => {
      if (q === 'star') {
        return ok('sw');
      }
      throw new Error('network');
    });

    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(
        <SearchScreen plugin={plugin} initialQuery="star" covered={false} onClose={() => {}} onOpenItem={() => {}} />,
      );
    });
    // The debounce (350 ms) and the RPC promise.
    await flush(400);
    await flush();

    const before = titles(r);
    expect(before.length).toBeGreaterThan(0);
    expect(mockSearch).toHaveBeenCalledTimes(1);

    // The user types another letter: the debounced refined search fails.
    await act(async () => {
      keyboard(r).props.onChange('stars');
    });
    await flush(400);
    await flush();

    expect(mockSearch).toHaveBeenCalledTimes(2);
    expect(mockSearch).toHaveBeenLastCalledWith('p1', 'stars', 1, {});
    // The results already on screen are still there instead of being replaced
    // by the "Ricerca non riuscita" block, and the failure is reported above
    // them.
    const after = new Set(titles(r));
    for (const t of new Set(before)) {
      expect(after.has(t)).toBe(true);
    }
    expect(after.size).toBeGreaterThan(0);
    expect(JSON.stringify(r.toJSON())).toContain('network');
  });
});