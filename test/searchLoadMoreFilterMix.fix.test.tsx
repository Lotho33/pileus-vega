import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// Search paging: the trailing «Carica altri» pages through the results on
// screen, so it must ask for the next page of *the filters those cards came
// from* — not for the filters the drawer holds now. A filter picked while the
// plugin does not answer keeps the old cards, and the row must not append a
// page of a different result set to them.
interface SearchReply {
  items: CatalogItem[];
  hasMore: boolean;
}

const GENRES: SearchFilter[] = [
  {id: 'genre', label: 'Genere', type: 'select', options: [{id: 'action', label: 'Azione'}]},
];

const mockSearch = jest.fn(
  (_pluginId: string, _query: string, _page: number, _filters: Record<string, string>): Promise<SearchReply> =>
    Promise.resolve({items: [], hasMore: false}),
);
const mockGetSearchFilters = jest.fn(async (_pluginId: string) => GENRES);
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
import {CarouselRow} from '../src/home/CarouselRow';
import {FilterPanel} from '../src/search/FilterPanel';
import {PluginInfo} from '../src/gen/media';
import type {CardModel} from '../src/home/model';
import type {CatalogItem, SearchFilter} from '../src/gen/media';

const PLUGIN = PluginInfo.fromPartial({pluginId: 'plg', name: 'Plug'});

const MAX_CALLS = 20;
const calls: string[] = [];
const inflight = new Map<string, (v: SearchReply) => void>();

// Only the unfiltered plugin answers: picking «Azione» is the offline plugin.
mockSearch.mockImplementation((_pluginId: string, query: string, page: number, filters: Record<string, string>) => {
  const tag = Object.keys(filters ?? {}).length ? JSON.stringify(filters) : '{}';
  const key = `${query}/${page}${tag}`;
  calls.push(key);
  if (calls.length > MAX_CALLS) {
    return Promise.reject(new Error('too many search requests'));
  }
  if (tag !== '{}') {
    return Promise.reject(new Error('plugin offline'));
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

const pageOf = (prefix: string, n: number) => Array.from({length: n}, (_, i) => item(`${prefix}${i}`));

// The whole list the row holds: it draws only the window around the focus,
// so the cards themselves are the ones to count.
function titles(r: TestRenderer.ReactTestRenderer): string[] {
  return r.root.findByType(CarouselRow).props.cards.map((c: CardModel) => c.title);
}

async function answer(key: string, ids: CatalogItem[], hasMore: boolean) {
  const resolve = inflight.get(key);
  expect(resolve).toBeDefined();
  await act(async () => {
    resolve?.({items: ids, hasMore});
  });
}

let r!: TestRenderer.ReactTestRenderer;

function render() {
  return act(async () => {
    r = TestRenderer.create(
      <SearchScreen plugin={PLUGIN} initialQuery="star" covered={false} onClose={() => {}} onOpenItem={() => {}} />,
    );
  });
}

describe('search: «Carica altri» pages the results on screen, not the live filters', () => {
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

  it('asks the next page with the filters the loaded cards came from', async () => {
    await render();
    await act(async () => {
      jest.advanceTimersByTime(350);
    });
    await answer('star/1{}', pageOf('u', 20), true);
    // 20 cards, hasMore: the row does not fill a screen, so nothing is asked
    // yet and the trailing card waits for a press.
    expect(calls).toEqual(['star/1{}']);
    expect(titles(r)).toHaveLength(20);

    // «Filtri» → «Azione»: the plugin does not answer, so the 20 old cards
    // stay on screen under the error bar (that part is wanted).
    await act(async () => {
      r.root.findAll(n => n.props?.accessibilityLabel === 'Filtri')[0].props.onPress();
    });
    await act(async () => {
      r.root.findByType(FilterPanel).props.onApply('genre', 'action');
    });
    // A filter change searches right away (0 ms), not on the debounce.
    await act(async () => {
      jest.advanceTimersByTime(0);
      await Promise.resolve();
    });
    expect(calls).toEqual(['star/1{}', 'star/1{"genre":"action"}']);
    expect(titles(r)).toHaveLength(20);

    // The row's trailing card («Riprova») is pressed: the page it must ask
    // for belongs to the 20 cards on screen, i.e. no filters.
    await act(async () => {
      r.root.findByType(CarouselRow).props.loadMore?.onLoad();
    });
    expect(calls).toEqual(['star/1{}', 'star/1{"genre":"action"}', 'star/2{}']);

    await answer('star/2{}', pageOf('v', 20), true);
    // 40 cards, all of one result set: the unfiltered «star».
    expect(titles(r)).toHaveLength(40);
    expect(titles(r).every(t => t.startsWith('Film u') || t.startsWith('Film v'))).toBe(true);
  });
});
