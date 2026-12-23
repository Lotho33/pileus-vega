// Regression: a plugin that answers get_catalog/search with a plain array is
// never paginated — every page returns the same items with hasMore true. A row
// that takes `hasMore` from the response as-is then asks for page 2, 3, 4… by
// itself, forever, while its trailing card still reads "Caricamento". A page
// that adds no new card must end the row (core/paging.ts: the app's own stop).
//
// The circuit breaker below is what stops the loop *without* the fix: the app
// has no limit of its own.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {CatalogDef, CatalogItem, PluginInfo} from '../src/gen/media';

// Read inside the jest.mock factories: prefixed with mock.
const mockMaxCalls = 30;
const mockCatalogPages: number[] = [];
const mockSearchPages: number[] = [];
/** The control case: fresh ids per page, so the row really grows. */
const mockPage = {fresh: false};
const mockItems = Array.from({length: 10}, (_, k) => ({
  id: `m${k}`,
  title: `Film ${k}`,
  mediaType: 'movie',
  posterUrl: 'https://example.invalid/p.png',
  extra: {},
})) as unknown as CatalogItem[];


jest.mock('../src/core/api', () => {
  const items = (page: number) =>
    mockPage.fresh
      ? mockItems.map(i => ({...i, id: `${i.id}-p${page}`, title: `${i.title}-p${page}`}))
      : mockItems;
  const breaker = (pages: number[]) => {
    if (pages.length > mockMaxCalls) {
      throw new Error('circuit breaker: the row never stopped asking');
    }
  };
  return {
  __esModule: true,
  mycelium: new Proxy(
    {
      getCatalog: async (_pluginId: string, _catalogId: string, page = 1) => {
        mockCatalogPages.push(page);
        breaker(mockCatalogPages);
        return {items: items(page), hasMore: true};
      },
      search: async (_pluginId: string, _query: string, page = 1) => {
        mockSearchPages.push(page);
        breaker(mockSearchPages);
        return {items: items(page), hasMore: true};
      },
      getSearchFilters: async () => [],
      // The "Nuovi episodi" row of the same plugin home reads this one.
      getNewEpisodes: async () => [],
    },
    // Anything else (GetNewEpisodes, prefetch, hero…): an empty answer.
    {get: (t: Record<string, unknown>, k: string) => (k in t ? t[k] : async () => ({items: [], hasMore: false}))},
  ),
  };
});

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}}), removeEventListener: () => {}}),
    // kepler's own mock has currentState as a function and no working
    // subscription: both make state gates and Dimensions misbehave.
    AppState: {currentState: 'active', addEventListener: () => {}, removeEventListener: () => {}},
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {PluginHome} from '../src/home/PluginHome';
import {SearchScreen} from '../src/search/SearchScreen';
import {computeLayout} from '../src/home/layout';

const noop = () => {};
const plugin = {pluginId: 'p1', name: 'Plugin', capabilities: ['catalog']} as PluginInfo;
const catalogs = [{id: 'movies', name: 'Film', type: 'movie'}] as CatalogDef[];

/** Walk the auto-load chain: every answer re-renders the row, whose effect asks for the next page. */
const settle = async (rounds = 40) => {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      jest.advanceTimersByTime(20);
    });
  }
};

/** Distinct card titles on screen: the row's cards and the hero's title. */
const cardsShown = (r: TestRenderer.ReactTestRenderer) =>
  new Set((JSON.stringify(r.toJSON()).match(/"Film [^"]+"/g) ?? []).map(m => m.slice(1, -1))).size;

/** The trailing "more" slot of the row: 'Caricamento', 'Riprova', or none. */
const moreCard = (r: TestRenderer.ReactTestRenderer) => {
  const all = r.root.findAll(
    x => x.props.accessibilityLabel === 'Caricamento' || x.props.accessibilityLabel === 'Riprova',
  );
  return all.length ? (all[0].props.accessibilityLabel as string) : '';
};

describe('a plugin that never paginates', () => {
  beforeEach(() => {
    mockCatalogPages.length = 0;
    mockSearchPages.length = 0;
    mockPage.fresh = false;
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('the home row stops after the page that adds no card', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(
        <PluginHome
          plugin={plugin}
          catalogs={catalogs}
          cw={[]}
          L={computeLayout(1920, 1080)}
          navOpen={false}
          inactive={false}
          refocus={{token: 0, restore: false}}
          onOpenNav={noop}
          onOpenSearch={noop}
          onOpenItem={noop}
          onCardMenu={noop}
        />,
      );
    });
    await settle();
    // Page 2 is asked once (the row cannot know before it arrives); the empty
    // page then closes the row, so the breaker never had to fire.
    expect(mockCatalogPages.length).toBeLessThan(mockMaxCalls);
    expect(moreCard(r)).toBe('');
    expect(cardsShown(r)).toBe(10);
    await act(async () => r.unmount());
  });

  it('the search row stops after the page that adds no result', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(
        <SearchScreen plugin={plugin} initialQuery="al" covered={false} onClose={noop} onOpenItem={noop} />,
      );
    });
    await settle();
    expect(mockSearchPages.length).toBeLessThan(mockMaxCalls);
    expect(moreCard(r)).toBe('');
    expect(cardsShown(r)).toBe(10);
    await act(async () => r.unmount());
  });
});

describe('an honest plugin still pages', () => {
  beforeEach(() => {
    mockCatalogPages.length = 0;
    mockSearchPages.length = 0;
    mockPage.fresh = true;
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('a row keeps loading while pages add new cards', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(
        <PluginHome
          plugin={plugin}
          catalogs={catalogs}
          cw={[]}
          L={computeLayout(1920, 1080)}
          navOpen={false}
          inactive={false}
          refocus={{token: 0, restore: false}}
          onOpenNav={noop}
          onOpenSearch={noop}
          onOpenItem={noop}
          onCardMenu={noop}
        />,
      );
    });
    // Fresh cards per page: the control. The row keeps growing, so what ends
    // it in the other cases is the empty page, not the app giving up.
    await settle(20);
    expect(mockCatalogPages.length).toBeGreaterThan(1);
    expect(cardsShown(r)).toBeGreaterThan(10);
    await act(async () => r.unmount());
  });
});