import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// Search paging: a next-page answer that lands after the query changed must
// not be asked for the new query at the old page, nor appended to the old
// cards.
interface SearchReply {
  items: CatalogItem[];
  hasMore: boolean;
}

const mockSearch = jest.fn(
  (_pluginId: string, _query: string, _page: number, _filters: Record<string, string>): Promise<SearchReply> =>
    Promise.resolve({items: [], hasMore: false}),
);
const mockGetSearchFilters = jest.fn(async (_pluginId: string) => [] as SearchFilter[]);
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {
    search: (pluginId: string, query: string, page: number, filters: Record<string, string>) =>
      mockSearch(pluginId, query, page, filters),
    getSearchFilters: (pluginId: string) => mockGetSearchFilters(pluginId),
  },
}));

const mockBacks: Array<() => boolean> = [];
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  // A Proxy, not a spread: the module's exports are lazy getters.
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({
      addEventListener: (_: string, fn: () => boolean) => {
        mockBacks.push(fn);
        return {remove: () => mockBacks.splice(mockBacks.indexOf(fn), 1)};
      },
    }),
    AppState: {currentState: 'active', addEventListener: () => {}, removeEventListener: () => {}},
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {SearchScreen} from '../src/search/SearchScreen';
import {OnScreenKeyboard} from '../src/components/OnScreenKeyboard';
import {PluginInfo} from '../src/gen/media';
import type {CatalogItem, SearchFilter} from '../src/gen/media';

const PLUGIN = PluginInfo.fromPartial({pluginId: 'plg', name: 'Plug'});

const MAX_CALLS = 20;
const calls: string[] = [];
const inflight = new Map<string, (v: SearchReply) => void>();

mockSearch.mockImplementation((_pluginId: string, query: string, page: number) => {
  const key = `${query}/${page}`;
  calls.push(key);
  if (calls.length > MAX_CALLS) {
    return Promise.reject(new Error('too many search requests'));
  }
  return new Promise<SearchReply>(resolve => {
    inflight.set(key, resolve);
  });
});

const item = (id: string): CatalogItem =>
  ({
    id,
    title: `Film ${id}`,
    mediaType: 'movie',
    posterUrl: '',
    year: 2020,
    rating: 0,
    isDir: false,
    providerId: '',
    showId: '',
    parentId: '',
    seasonNumber: 0,
    episodeNumber: 0,
    directStreamUrl: '',
    isExternal: false,
    extra: {},
    logoUrl: '',
    bannerUrl: '',
    rank: 0,
    badge: '',
  } as unknown as CatalogItem);

const page = (ids: string[]) => ids.map(item);

// The titles of the cards the row has drawn (a label sits on the card's
// composite and again on its host element: dedupe).
function titles(r: TestRenderer.ReactTestRenderer): string[] {
  const out = new Set<string>();
  const walk = (i: TestRenderer.ReactTestInstance) => {
    const label = i.props?.accessibilityLabel;
    if (typeof label === 'string' && label.startsWith('Film ')) {
      out.add(label);
    }
    i.children.forEach(c => {
      if (typeof c !== 'string') {
        walk(c);
      }
    });
  };
  walk(r.root);
  return [...out];
}

async function answer(key: string, ids: string[], hasMore: boolean) {
  const resolve = inflight.get(key);
  expect(resolve).toBeDefined();
  await act(async () => {
    resolve?.({items: page(ids), hasMore});
  });
}

async function type(q: string) {
  await act(async () => {
    r.root.findByType(OnScreenKeyboard).props.onChange(q);
  });
}

let r!: TestRenderer.ReactTestRenderer;

function render() {
  return act(async () => {
    r = TestRenderer.create(
      <SearchScreen plugin={PLUGIN} initialQuery="abc" covered={false} onClose={() => {}} onOpenItem={() => {}} />,
    );
  });
}

describe('search: a page in flight while the query changes', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    calls.length = 0;
    inflight.clear();
  });
  afterEach(async () => {
    await act(async () => {
      r.unmount();
    });
    jest.useRealTimers();
  });

  it('asks the next page for the query the results belong to, not the typed one', async () => {
    await render();
    await act(async () => {
      jest.advanceTimersByTime(350);
    });
    await answer('abc/1', ['a', 'b', 'c', 'd', 'e'], true);
    // The short row asks for the next page straight away.
    expect(calls).toEqual(['abc/1', 'abc/2']);

    // "D" is typed while "abc" page 2 is still on the wire: the 350 ms
    // debounce for "abcD" is running, its own page 1 not asked yet.
    await type('abcD');
    await answer('abc/2', ['x', 'y', 'z'], true);

    // The row asks for the page after the ones on screen, which belong to
    // "abc": asking "abcD" page 3 would skip its page 1.
    expect(calls).toEqual(['abc/1', 'abc/2', 'abc/3']);

    // Now the real search for "abcD" starts, and the old "abc" cards are
    // replaced by its own results.
    await act(async () => {
      jest.advanceTimersByTime(350);
    });
    await answer('abcD/1', ['p', 'q'], false);
    expect(titles(r)).toEqual(['Film p', 'Film q']);
  });

  it('drops a late page of the old query instead of appending it to the new results', async () => {
    await render();
    await act(async () => {
      jest.advanceTimersByTime(350);
    });
    await answer('abc/1', ['a', 'b', 'c', 'd', 'e'], true);
    await type('abcD');
    await answer('abc/2', ['x', 'y', 'z'], true);
    expect(calls).toContain('abc/3');

    await act(async () => {
      jest.advanceTimersByTime(350);
    });
    await answer('abcD/1', ['p', 'q'], false);
    expect(titles(r)).toEqual(['Film p', 'Film q']);

    // "abc" page 3 answers after the results are already "abcD"'s.
    await answer('abc/3', ['r', 's'], true);
    expect(titles(r)).toEqual(['Film p', 'Film q']);
  });
});
