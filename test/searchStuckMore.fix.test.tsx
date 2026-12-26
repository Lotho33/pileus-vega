// A next-page answer dropped because a newer search moved seq on used to
// return without releasing the row's `loadingMore` latch: the trailing card
// stayed «Caricamento» for the rest of the session, unpressable (the row only
// arms a press when `failed`), while core/paging.ts kept both shouldLoadMore
// and fillsAtOnce false. The refined query's page 1 then fails, so nothing
// else ever resets it.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {CatalogItem, PluginInfo, SearchFilter} from '../src/gen/media';

interface SearchReply {
  items: CatalogItem[];
  hasMore: boolean;
}

const calls: string[] = [];
const pending = new Map<string, {resolve: (v: SearchReply) => void; reject: (e: Error) => void}>();

const mockSearch = jest.fn(
  (_pluginId: string, _query: string, _page: number, _filters: Record<string, string>): Promise<SearchReply> =>
    Promise.resolve({items: [], hasMore: false}),
);
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: new Proxy(
    {
      search: (pluginId: string, q: string, page: number, filters: Record<string, string>) =>
        mockSearch(pluginId, q, page, filters),
      getSearchFilters: async (_pluginId: string) => [] as SearchFilter[],
    },
    // Anything else: an empty answer.
    {get: (t: Record<string, unknown>, k: string) => (k in t ? t[k] : async () => ({items: [], hasMore: false}))},
  ),
}));

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}}), removeEventListener: () => {}}),
    AppState: {currentState: 'active', addEventListener: () => {}, removeEventListener: () => {}},
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {SearchScreen} from '../src/search/SearchScreen';
import {OnScreenKeyboard} from '../src/components/OnScreenKeyboard';

const PLUGIN = {pluginId: 'plg', name: 'Plug'} as unknown as PluginInfo;

mockSearch.mockImplementation((_pluginId: string, query: string, page: number) => {
  const key = `${query}/${page}`;
  calls.push(key);
  if (calls.length > 20) {
    return Promise.reject(new Error('too many search requests'));
  }
  return new Promise<SearchReply>((resolve, reject) => pending.set(key, {resolve, reject}));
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

/** The row's trailing card: 'Caricamento', 'Riprova', or none. */
function moreCard(r: TestRenderer.ReactTestRenderer): string {
  const all = r.root.findAll(
    n =>
      (n.props.accessibilityLabel === 'Caricamento' || n.props.accessibilityLabel === 'Riprova') &&
      typeof n.props.onPress === 'function',
  );
  return all.length ? (all[0].props.accessibilityLabel as string) : '';
}

async function flush(ms = 0) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

function answer(key: string, ids: string[], hasMore: boolean) {
  const p = pending.get(key);
  expect(p).toBeDefined();
  return act(async () => {
    p?.resolve({items: page(ids), hasMore});
  });
}

function fail(key: string) {
  const p = pending.get(key);
  expect(p).toBeDefined();
  return act(async () => {
    p?.reject(new Error('network'));
  });
}

async function type(r: TestRenderer.ReactTestRenderer, q: string) {
  await act(async () => {
    r.root.findByType(OnScreenKeyboard).props.onChange(q);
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

describe('search: a dropped next page', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    calls.length = 0;
    pending.clear();
  });
  afterEach(async () => {
    await act(async () => {
      r.unmount();
    });
    jest.useRealTimers();
  });

  it('leaves the row retryable instead of «Caricamento» forever', async () => {
    await render();
    await flush(350);
    expect(calls).toEqual(['star/1']);
    await answer('star/1', ['a', 'b', 'c', 'd', 'e'], true);
    // The short row asks for the next page straight away.
    expect(calls).toEqual(['star/1', 'star/2']);

    // The query is refined while "star" page 2 is on the wire, and the new
    // page 1 fails: its results never replace the ones on screen.
    await type(r, 'zzz');
    await flush(350);
    expect(calls).toEqual(['star/1', 'star/2', 'zzz/1']);
    await fail('zzz/1');
    expect(JSON.stringify(r.toJSON())).toContain('network');

    // The late page is dropped (a newer search moved seq on).
    await answer('star/2', ['x', 'y'], true);
    await flush(60000);
    expect(calls).toEqual(['star/1', 'star/2', 'zzz/1']);
    // No spinner turning for the rest of the session: the row ends in
    // «Riprova», and pressing it asks the next page again.
    expect(moreCard(r)).toBe('Riprova');
    await act(async () => {
      r.root.findAll(
        n => n.props.accessibilityLabel === 'Riprova' && typeof n.props.onPress === 'function',
      )[0].props.onPress();
    });
    // The page that was dropped is asked again (results are still page 1).
    expect(calls).toEqual(['star/1', 'star/2', 'zzz/1', 'star/2']);
  });

  it('control: a page that answers clears the spinner', async () => {
    await render();
    await flush(350);
    await answer('star/1', ['a', 'b', 'c', 'd', 'e'], true);
    expect(calls).toEqual(['star/1', 'star/2']);
    await answer('star/2', ['x', 'y', 'z'], true);
    expect(calls).toEqual(['star/1', 'star/2', 'star/3']);
    await answer('star/3', ['w'], false);
    await flush(60000);
    expect(moreCard(r)).toBe('');
  });
});