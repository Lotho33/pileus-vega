// Regression (audit: "Il timer di aggiornamento della riga live riparte da
// zero a ogni re-render della shell"): HomeScreen passed
// `applyCatalogPrefs(plugin.pluginId, plugin.catalogs, prefs)` inline — with a
// saved order/visibility for that plugin it is a NEW array on every render —
// and PluginHome keyed its live-row refresh effect on that array's identity.
// Every re-render of the shell (nav, details, player, menu) cleared the 60 s
// interval and started a new one, so a live row only ever reloaded while the
// user stood still on the same screen for a full minute.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {CatalogDef, PluginInfo} from '../src/gen/media';
import {applyCatalogPrefs, parsePluginPrefs} from '../src/core/prefs';
import {PluginHome} from '../src/home/PluginHome';

/** getCatalog calls as "plugin:catalog:page". */
const mockCalls: string[] = [];
/** Ids of the 60 s intervals created, and of the live ones cleared. */
const mockLive: number[] = [];
const mockCleared: number[] = [];
const LIVE_REFRESH_MS = 60_000;

/** A saved order for alpha: applyCatalogPrefs then builds a new array each call. */
let mockProfile = {
  profileId: 'p1',
  preferencesJson: JSON.stringify({v: 1, plugins: {catalogs: {alpha: {order: ['movies', 'live1']}}}}),
};
const mockAuth = {
  // Stable: a fresh object per render would make HomeScreen refetch forever.
  get profile() {
    return mockProfile;
  },
  exitProfile: () => {},
  sessionExpired: () => {},
};
const mockMyList = {supported: false};
const plugin = {pluginId: 'alpha', name: 'ALPHA', capabilities: ['catalog']} as PluginInfo;

const catalog = (id: string, type: string) => ({id, name: id, type}) as CatalogDef;

jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: new Proxy({} as Record<string, unknown>, {
    // Anything the probe does not stub (prefetch, hero…): an empty answer.
    get: (_t, k) => mockApi[String(k)] ?? (async () => ({items: [], hasMore: false})),
  }),
}));
const mockApi: Record<string, unknown> = {
  listPlugins: async () => [{...plugin, catalogs: [catalog('live1', 'live'), catalog('movies', 'movie')]}],
  getCatalog: async (pluginId: string, catalogId: string, page = 1) => {
    mockCalls.push(`${pluginId}:${catalogId}:${page}`);
    return {items: [{id: 'm1', title: 'In onda', mediaType: 'video', posterUrl: 'https://x.invalid/p.png'}], hasMore: false};
  },
  getNewEpisodes: async () => [],
  creds: {profileId: 'p1'},
};

// The shell's siblings and the panels stacked over the home stay out of it:
// only HomeScreen's own props and PluginHome's timers are under test.
jest.mock('../src/details/DetailsScreen', () => ({DetailsScreen: () => null}));
jest.mock('../src/details/LivePopup', () => ({LivePopup: () => null}));
jest.mock('../src/details/MediaInfoPopup', () => ({MediaInfoPopup: () => null}));
jest.mock('../src/player/PlayerScreen', () => ({PlayerScreen: () => null}));
jest.mock('../src/screens/SettingsScreen', () => ({SettingsScreen: () => null}));
jest.mock('../src/search/SearchScreen', () => ({SearchScreen: () => null}));
jest.mock('../src/home/MyListScreen', () => ({MyListScreen: () => null}));
jest.mock('../src/home/CalendarScreen', () => ({CalendarScreen: () => null}));
jest.mock('../src/home/QuickSearch', () => ({QuickSearch: () => null}));
jest.mock('../src/home/PluginNav', () => ({
  PluginNav: () => null,
  prefetchPluginIcons: () => {},
  NAV_IN_MS: 0,
  NAV_OUT_MS: 0,
}));
jest.mock('../src/core/remote', () => ({setRemoteEnabled: () => {}, setRemotePlayHandler: () => {}}));
jest.mock('../src/core/cwOffline', () => ({__esModule: true, fetchContinueWatching: async () => []}));
jest.mock('../src/core/myList', () => ({
  __esModule: true,
  useMyList: () => mockMyList,
  myList: {refresh: async () => {}},
  canSave: () => false,
  myListItemFrom: () => null,
  myListMessage: () => '',
}));
jest.mock('../src/state/auth', () => ({
  __esModule: true,
  useAuth: () => mockAuth,
  errorText: (e: unknown) => `${e}`,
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

import {HomeScreen} from '../src/screens/HomeScreen';

let rawSetInterval!: typeof setInterval;
let rawClearInterval!: typeof clearInterval;

/** The `catalogs` the shell handed PluginHome on its last render. */
const catalogsProps = (r: TestRenderer.ReactTestRenderer): CatalogDef[][] =>
  r.root.findAll(n => n.type === PluginHome).map(n => n.props.catalogs as CatalogDef[]);

async function mount() {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<HomeScreen />);
  });
  await act(async () => {});
  return r;
}

/** Let the rows' first page land. */
async function settle(rounds = 6) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      jest.advanceTimersByTime(20);
    });
  }
}

/** Any re-render of the shell, as opening/closing the nav or the player is. */
function rerender(r: TestRenderer.ReactTestRenderer) {
  act(() => {
    r.update(<HomeScreen />);
  });
}

describe('la riga live sotto i re-render della shell', () => {
  beforeEach(() => {
    mockCalls.length = 0;
    mockLive.length = 0;
    mockCleared.length = 0;
    mockProfile = {
      profileId: 'p1',
      preferencesJson: JSON.stringify({v: 1, plugins: {catalogs: {alpha: {order: ['movies', 'live1']}}}}),
    };
    // Fake timers for the app's own ones, but async act() drives itself with
    // setImmediate: faking it makes it never flush.
    jest.useFakeTimers({doNotFake: ['setImmediate']});
    // Wrapped after the fake timers are in place: only the 60 s live refresh
    // is counted, the focus/animation timers of the rows are not.
    rawSetInterval = globalThis.setInterval;
    rawClearInterval = globalThis.clearInterval;
    globalThis.setInterval = ((fn: unknown, ms?: number, ...rest: unknown[]) => {
      const id = (rawSetInterval as (...a: unknown[]) => number)(fn, ms, ...rest);
      if (ms === LIVE_REFRESH_MS) {
        mockLive.push(id);
      }
      return id;
    }) as typeof setInterval;
    globalThis.clearInterval = ((id: number) => {
      if (mockLive.includes(id)) {
        mockCleared.push(id);
      }
      rawClearInterval(id as never);
    }) as typeof clearInterval;
  });
  afterEach(() => {
    globalThis.setInterval = rawSetInterval;
    globalThis.clearInterval = rawClearInterval;
    jest.useRealTimers();
  });

  it('la shell passa lo stesso array a ogni render, con un ordine salvato', async () => {
    // The premise: with a saved order applyCatalogPrefs builds a new array on
    // every call, so passing it inline in the JSX changed the prop's identity
    // at each re-render of the shell.
    const defs = [catalog('live1', 'live'), catalog('movies', 'movie')];
    const prefs = parsePluginPrefs(mockProfile.preferencesJson);
    expect(applyCatalogPrefs('alpha', defs, prefs)).not.toBe(defs);

    const r = await mount();
    const before = catalogsProps(r)[0];
    rerender(r);
    rerender(r);
    // Same content and same identity: PluginHome's rows and its live timer
    // survive a re-render of the shell.
    expect(catalogsProps(r)[0]).toBe(before);
    await act(async () => r.unmount());
  });

  it('un re-render della shell non riavvia il timer dei 60 s', async () => {
    const r = await mount();
    await settle();
    expect(mockLive.length).toBe(1);
    rerender(r);
    rerender(r);
    expect(mockLive.length).toBe(1);
    expect(mockCleared.length).toBe(0);
    await act(async () => r.unmount());
  });

  it('a 60 s da schermo la riga live si ricarica, pur con re-render ogni 20 s', async () => {
    const r = await mount();
    await settle();
    mockCalls.length = 0;
    for (let t = 0; t < 80_000; t += 20_000) {
      rerender(r);
      await act(async () => {
        jest.advanceTimersByTime(20_000);
      });
    }
    expect(mockCalls).toContain('alpha:live1:1');
    await act(async () => r.unmount());
  });
});