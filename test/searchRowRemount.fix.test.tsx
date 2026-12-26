import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// Search: correcting the query must not rebuild the results row from
// scratch (its covers, its window, its reveal) and must ask for focus back
// on it when the row was the one holding focus.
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

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  // A Proxy, not a spread: the module's exports are lazy getters.
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
    AppState: {currentState: 'active', addEventListener: () => {}, removeEventListener: () => {}},
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {CarouselRow} from '../src/home/CarouselRow';
import {SearchScreen} from '../src/search/SearchScreen';
import {OnScreenKeyboard} from '../src/components/OnScreenKeyboard';
import {applyRemoteCommand} from '../src/core/remote';
import {PluginInfo, RemoteCommand} from '../src/gen/media';
import type {CatalogItem, SearchFilter} from '../src/gen/media';

const PLUGIN = PluginInfo.fromPartial({pluginId: 'plg', name: 'Plug'});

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

const inflight = new Map<string, (v: SearchReply) => void>();
mockSearch.mockImplementation(
  (_pluginId: string, query: string, page_: number) =>
    new Promise<SearchReply>(resolve => {
      inflight.set(`${query}/${page_}`, resolve);
    }),
);

let r!: TestRenderer.ReactTestRenderer;

async function render() {
  await act(async () => {
    r = TestRenderer.create(
      <SearchScreen plugin={PLUGIN} initialQuery="star" covered={false} onClose={() => {}} onOpenItem={() => {}} />,
    );
  });
}

async function search(query: string, ids: string[]) {
  await act(async () => {
    jest.advanceTimersByTime(350);
  });
  const resolve = inflight.get(`${query}/1`);
  expect(resolve).toBeDefined();
  await act(async () => {
    resolve?.({items: page(ids), hasMore: false});
  });
}

/** Typed on the TV's own keyboard. */
async function type(q: string) {
  await act(async () => {
    r.root.findByType(OnScreenKeyboard).props.onChange(q);
  });
}

/** Typed on the phone's remote, while the TV keyboard is folded away. */
async function typeOnPhone(q: string) {
  await act(async () => {
    applyRemoteCommand(RemoteCommand.fromPartial({text: q}));
  });
}

describe('search: a corrected query keeps the row and its focus', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    inflight.clear();
  });
  afterEach(async () => {
    await act(async () => {
      r.unmount();
    });
    jest.useRealTimers();
  });

  it('does not rebuild the row on a new answer', async () => {
    await render();
    await search('star', ['a', 'b', 'c']);
    const before = r.root.findByType(CarouselRow);
    expect(before.props.cards.length).toBe(3);

    await type('stars');
    await search('stars', ['z', 'y']);

    expect(r.root.findByType(CarouselRow)).toBe(before);
  });

  it('asks for focus back on the row when it was holding it', async () => {
    await render();
    await search('star', ['a', 'b', 'c']);
    // The row takes focus from the keyboard: browsing a card folds it away.
    await act(async () => {
      r.root.findByType(CarouselRow).props.onFocusCard(1, false, false);
    });
    expect(r.root.findAllByType(OnScreenKeyboard)).toHaveLength(0);

    await typeOnPhone('stars');
    await search('stars', ['z', 'y']);

    expect(r.root.findByType(CarouselRow).props.focusRequest).not.toBeNull();
  });

  it('leaves the keyboard alone while it is up', async () => {
    await render();
    await search('star', ['a', 'b', 'c']);
    expect(r.root.findAllByType(OnScreenKeyboard)).toHaveLength(1);

    await type('stars');
    await search('stars', ['z', 'y']);

    expect(r.root.findByType(CarouselRow).props.focusRequest).toBeNull();
  });
});
