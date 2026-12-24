// Regression (audit: "HomeScreen e PluginHome ignorano remoteAccessAsking()"):
// una richiesta di controllo remoto del telefono (components/RemoteAccessDialog)
// è sopra *ogni* scherma, non solo il player. PlayerScreen lascia a lei i tasti
// (remoteAccessAsking() in src/player/PlayerScreen.tsx), la Home e la sua riga
// no: Back usciva dall'app invece di essere "Rifiuta", ↑ apriva QuickSearch
// dietro al dialog e → chiudeva il nav sotto al player.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {CatalogDef, CatalogItem, PluginInfo} from '../src/gen/media';

const mockListPlugins = jest.fn();
const mockExitProfile = jest.fn();
const mockSessionExpired = jest.fn(async () => {});
const mockAnswer = jest.fn(async (_id: string, _allow: boolean) => ({}));
const mockExitApp = jest.fn();

// The Back listeners, in registration order: kepler dispatches from the end.
const mockBacks: Array<() => boolean> = [];
// Every useTVEventHandler listener: kepler broadcasts one key to all of them.
const mockTv: Array<(e: {eventType: string; eventKeyAction?: number}) => void> = [];
// What the shell handed PluginHome / PlayerScreen on their last render.
const mockHome: {current: Record<string, unknown> | null} = {current: null};
const mockPlayer: {current: Record<string, unknown> | null} = {current: null};
const mockOpenSearch = jest.fn();

jest.mock('../src/state/auth', () => ({
  useAuth: () => ({
    profile: {profileId: 'p1', preferencesJson: ''},
    exitProfile: mockExitProfile,
    sessionExpired: mockSessionExpired,
  }),
  errorText: (e: unknown) => String(e),
}));

// Built inside the factory: it runs while this file's imports are evaluated,
// before the module body (and `items` / the mock fns below) has run.
jest.mock('../src/core/api', () => {
  const items = [0, 1, 2, 3].map(k => ({
    id: `m${k}`,
    title: `Film ${k}`,
    mediaType: 'movie',
    posterUrl: 'https://example.invalid/p.png',
    extra: {},
  }));
  const known: Record<string, unknown> = {
    listPlugins: () => mockListPlugins(),
    getCatalog: async () => ({items, hasMore: false}),
    getStreams: async () => [],
    getSearchFilters: async () => [],
    getNewEpisodes: async () => [],
    deleteProgress: async () => ({}),
    triggerRefresh: async () => ({ok: true, message: ''}),
    answerRemoteAccess: (id: string, allow: boolean) => mockAnswer(id, allow),
    reportRemoteState: async () => ({}),
    // The long poll stays open: an answer that resolves at once would spin
    // core/remote's loop on microtasks and never let the timers run.
    pollRemote: () => new Promise(() => {}),
    prefetchDetails: async () => ({}),
  };
  return {
    __esModule: true,
    // Lazy: anything else (hero, warm…) answers empty.
    mycelium: new Proxy(known, {get: (t, k) => (k in t ? t[String(k)] : async () => ({items: [], hasMore: false}))}),
  };
});

jest.mock('../src/core/cwOffline', () => ({
  fetchContinueWatching: jest.fn(async () => []),
  deleteProgress: jest.fn(async () => ({})),
}));

jest.mock('../src/core/myList', () => ({
  canSave: () => false,
  myList: {refresh: jest.fn(async () => {}), toggle: jest.fn(async () => ''), contains: () => false},
  myListItemFrom: () => ({}),
  myListMessage: () => '',
  useMyList: () => ({supported: false}),
}));

// The row's cells are not what is measured: only PluginHome's key handling is.
jest.mock('../src/home/CarouselRow', () => ({
  __esModule: true,
  captionBlock: (fs: number) => fs * 2.6 + 16,
  CarouselRow: () => null,
}));

// Only the shell is under test: the pages it stacks are stubbed, PluginHome
// only reports the props it was handed.
jest.mock('../src/home/PluginHome', () => ({
  PluginHome: (p: Record<string, unknown>) => {
    mockHome.current = p;
    return null;
  },
}));
jest.mock('../src/home/PluginNav', () => ({
  PluginNav: () => null,
  prefetchPluginIcons: jest.fn(),
  NAV_IN_MS: 200,
  NAV_OUT_MS: 150,
}));
jest.mock('../src/home/QuickSearch', () => ({QuickSearch: () => null}));
jest.mock('../src/home/MyListScreen', () => ({MyListScreen: () => null}));
jest.mock('../src/home/CalendarScreen', () => ({CalendarScreen: () => null}));
jest.mock('../src/screens/SettingsScreen', () => ({SettingsScreen: () => null}));
jest.mock('../src/search/SearchScreen', () => ({SearchScreen: () => null}));
jest.mock('../src/player/PlayerScreen', () => ({
  PlayerScreen: (p: Record<string, unknown>) => {
    mockPlayer.current = p;
    return null;
  },
}));
jest.mock('../src/details/DetailsScreen', () => ({DetailsScreen: () => null}));
jest.mock('../src/details/LivePopup', () => ({LivePopup: () => null}));
jest.mock('../src/details/MediaInfoPopup', () => ({MediaInfoPopup: () => null}));

// core/remote.ts stays real: the asks and remoteAccessAsking() are the point.
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const React = require('react');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => React.createElement(actual.View, p),
    AppState: {currentState: 'active', addEventListener: () => ({remove: () => {}}), removeEventListener: () => {}},
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
    useKeplerBackHandler: () => ({
      addEventListener: (_: string, fn: () => boolean) => {
        mockBacks.push(fn);
        return {
          remove: () => {
            const i = mockBacks.indexOf(fn);
            if (i >= 0) {
              mockBacks.splice(i, 1);
            }
          },
        };
      },
      exitApp: () => mockExitApp(),
    }),
    useTVEventHandler: (cb: (e: {eventType: string; eventKeyAction?: number}) => void) => {
      React.useEffect(() => {
        mockTv.push(cb);
        return () => {
          const i = mockTv.indexOf(cb);
          if (i >= 0) {
            mockTv.splice(i, 1);
          }
        };
      }, [cb]);
    },
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {RemoteAccessHost} from '../src/components/RemoteAccessDialog';
// The real one: it is the row that takes the D-pad keys (the shell's own
// PluginHome is stubbed above to watch the props it hands down).
const {PluginHome} = jest.requireActual<typeof import('../src/home/PluginHome')>('../src/home/PluginHome');
import {computeLayout} from '../src/home/layout';
import {HomeScreen} from '../src/screens/HomeScreen';
import {applyRemoteCommand, clearRemoteAccess, remoteAccessAsking} from '../src/core/remote';
import {RemoteCommand, RemotePlay} from '../src/gen/media';

const plugin = {
  pluginId: 'alpha',
  name: 'Alpha',
  version: '1',
  isReady: true,
  capabilities: [],
  catalogs: [{id: 'movies', name: 'Film', type: 'movie'}],
  statusLabel: 'ready',
  statusDetail: '',
  needsConfig: false,
  reachable: true,
  lastOkUnix: 0,
} as unknown as PluginInfo;
const catalogs = [{id: 'movies', name: 'Film', type: 'movie'}] as CatalogDef[];

const play = RemoteCommand.fromPartial({
  play: {pluginId: 'alpha', streamId: 's1', sourceLabel: 'WebDL', title: 'Il film', isLive: false} as RemotePlay,
});
const ask = RemoteCommand.fromPartial({
  fromDeviceId: 'phone-5',
  fromLabel: 'Pixel 8',
  accessRequest: {fromProfileName: 'Marco'},
});

/** One Back press: the newest listener first, the first `true` wins. */
const pressBack = () => {
  for (let i = mockBacks.length - 1; i >= 0; i--) {
    if (mockBacks[i]()) {
      return true;
    }
  }
  return false;
};

/** One key press: broadcast to every listener, as kepler does. */
const pressKey = (eventType: string) => {
  for (const cb of [...mockTv]) {
    cb({eventType, eventKeyAction: 0});
  }
};

const text = (r: TestRenderer.ReactTestRenderer) => JSON.stringify(r.toJSON());

describe('la Home sotto una richiesta di telecomando', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;

  beforeEach(() => {
    mockBacks.length = 0;
    mockTv.length = 0;
    mockHome.current = null;
    mockPlayer.current = null;
    mockListPlugins.mockReset();
    mockListPlugins.mockResolvedValue([plugin]);
    mockAnswer.mockClear();
    mockExitApp.mockClear();
    mockOpenSearch.mockClear();
    jest.useFakeTimers();
  });

  afterEach(() => {
    act(() => r?.unmount());
    r = null;
    act(() => clearRemoteAccess());
    jest.useRealTimers();
  });

  async function home() {
    await act(async () => {
      r = TestRenderer.create(
        <>
          <HomeScreen />
          <RemoteAccessHost />
        </>,
      );
    });
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        jest.advanceTimersByTime(20);
      });
    }
  }

  it("Back rifiuta la richiesta invece di uscire dall'app", async () => {
    await home();
    // Il telefono avvia "Guarda su TV", poi chiede il telecomando.
    act(() => applyRemoteCommand(play));
    act(() => applyRemoteCommand(ask));
    expect(remoteAccessAsking()).toBe(true);
    expect(text(r!)).toContain('Pixel 8 (Marco) vuole usare il telecomando');

    // Il video finisce: la Home si rimonta e rimettere il suo listener Back
    // *sopra* quello del dialog.
    act(() => (mockPlayer.current?.onExit as () => void)());
    expect(remoteAccessAsking()).toBe(true);

    act(() => {
      pressBack();
      pressBack();
    });
    expect(mockExitApp).not.toHaveBeenCalled();
    // Back è "Rifiuta": la richiesta è risposta, non l'app chiusa.
    expect(mockAnswer).toHaveBeenCalledWith('phone-5', false);
  });

  it('↑ non apre QuickSearch dietro al dialog', async () => {
    // PluginHome sola: la sua riga è quella che riceve i tasti D-pad.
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
          onOpenNav={() => {}}
          onOpenSearch={mockOpenSearch}
          onOpenItem={() => {}}
          onCardMenu={() => {}}
        />,
      );
    });
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        jest.advanceTimersByTime(20);
      });
    }
    expect(mockOpenSearch).not.toHaveBeenCalled();

    act(() => applyRemoteCommand(ask));
    expect(remoteAccessAsking()).toBe(true);
    // ↑ sulla prima riga apre la ricerca rapida: sotto al dialog non deve.
    act(() => pressKey('up'));
    expect(mockOpenSearch).not.toHaveBeenCalled();

    // E senza la richiesta sul schermo ↑ funziona ancora.
    act(() => clearRemoteAccess());
    expect(remoteAccessAsking()).toBe(false);
    act(() => pressKey('up'));
    expect(mockOpenSearch).toHaveBeenCalledTimes(1);
  });

  it('→ col player aperto non chiude il nav dietro di lui', async () => {
    await home();
    act(() => (mockHome.current?.onOpenNav as () => void)());
    expect(mockHome.current?.navOpen).toBe(true);

    // Il telefono avvia "Guarda su TV" con il nav ancora aperto.
    act(() => applyRemoteCommand(play));
    expect(mockPlayer.current).not.toBeNull();
    expect(mockHome.current?.navOpen).toBe(true);

    act(() => pressKey('right'));
    expect(mockHome.current?.navOpen).toBe(true);
  });
});
