// Regression (audit: «PluginNav non è memoizzato»): il pannello laterale resta
// montato anche chiuso (HomeScreen: «Always mounted», PluginNav: off-screen),
// ma riceve props nuove a ogni render della shell — `actions` e `onSelect`
// sono letterali nuovi a ogni build — e non è memoizzato: ogni re-render della
// Home (il toast del Back, un popup, qualsiasi cambio di stato) ricostruiva
// tutte le righe del nav, ognuna col suo Animated.View, il suo Pressable
// focusabile e il suo testo.
//
// Le righe si contano dai giri del corpo di NavItem: è l'unico chiamante di
// useFocusScale(..., 'navItems') (src/home/PluginNav.tsx).

import React from 'react';
import {act, create} from 'react-test-renderer';
import type {ReactTestRenderer} from 'react-test-renderer';

/** giri del corpo di NavItem, dal conteggio di useFocusScale('navItems') */
let mockNavRows = 0;
// I listener Back, in ordine di registrazione: kepler dispatcha dall'ultimo.
const mockBacks: Array<() => boolean> = [];

jest.mock('../src/state/auth', () => {
  // Stabili fra i render: la shell memoizza le prefs (e la lista dei plugin)
  // su `profile`, e `load()` su exitProfile/sessionExpired — come il vero
  // AuthProvider, che li costruisce con useCallback.
  const profile = {profileId: 'p1', preferencesJson: ''};
  const exitProfile = () => {};
  const sessionExpired = async () => {};
  return {
    useAuth: () => ({profile, exitProfile, sessionExpired}),
    errorText: (e: unknown) => String(e),
  };
});

// Built inside the factory: it runs while this file's imports are evaluated.
jest.mock('../src/core/api', () => {
  const list = [0, 1, 2].map(k => ({
    pluginId: `p${k}`,
    name: `Plugin ${k}`,
    version: '1.0',
    isReady: true,
    capabilities: [],
    catalogs: [{id: 'movies', name: 'Film', type: 'movie'}],
    statusLabel: 'ready',
    statusDetail: '',
    needsConfig: false,
    reachable: true,
    lastOkUnix: 0,
  }));
  const known: Record<string, unknown> = {
    listPlugins: () => Promise.resolve(list),
    // Il long poll resta aperto: una risposta immediata girerebbe il loop di
    // core/remote su microtask e non lascierebbe running ai timer.
    pollRemote: () => new Promise(() => {}),
  };
  return {
    __esModule: true,
    mycelium: new Proxy(known, {get: (t, k) => (k in t ? t[String(k)] : async () => ({items: [], hasMore: false}))}),
  };
});

jest.mock('../src/core/cwOffline', () => ({
  fetchContinueWatching: jest.fn(async () => []),
  deleteProgress: jest.fn(async () => ({})),
}));

// supported: false → il nav ha due azioni (Calendario, Impostazioni).
jest.mock('../src/core/myList', () => ({
  canSave: () => false,
  myList: {refresh: jest.fn(async () => {}), toggle: jest.fn(async () => ''), contains: () => false},
  myListItemFrom: () => ({}),
  myListMessage: () => '',
  useMyList: () => ({supported: false}),
}));

jest.mock('../src/components/Motion', () => {
  const actual = jest.requireActual('../src/components/Motion');
  return {
    ...actual,
    useFocusScale: (_on: boolean, _to: number, feature?: string) => {
      if (feature === 'navItems') {
        mockNavRows++;
      }
      return 1;
    },
    useInOut: () => ({interpolate: () => 0}),
  };
});

jest.mock('@amazon-devices/react-native-svg', () => ({SvgXml: () => null}));
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: actual.View,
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
      exitApp: () => {},
    }),
    useTVEventHandler: () => {},
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

// Solo la shell e il nav sono sotto test: la riga e le pagine impilate sono
// stub, il nav resta quello vero.
jest.mock('../src/home/PluginHome', () => ({PluginHome: () => null}));
jest.mock('../src/home/QuickSearch', () => ({QuickSearch: () => null}));
jest.mock('../src/home/MyListScreen', () => ({MyListScreen: () => null}));
jest.mock('../src/home/CalendarScreen', () => ({CalendarScreen: () => null}));
jest.mock('../src/screens/SettingsScreen', () => ({SettingsScreen: () => null}));
jest.mock('../src/search/SearchScreen', () => ({SearchScreen: () => null}));
jest.mock('../src/player/PlayerScreen', () => ({PlayerScreen: () => null}));
jest.mock('../src/details/DetailsScreen', () => ({DetailsScreen: () => null}));
jest.mock('../src/details/LivePopup', () => ({LivePopup: () => null}));
jest.mock('../src/details/MediaInfoPopup', () => ({MediaInfoPopup: () => null}));

import {HomeScreen} from '../src/screens/HomeScreen';

/** 3 plugin + 2 azioni: le righe del pannello. */
const ROWS = 5;

/** Un wrapper attorno alla shell: rimontarla la fa re-renderizzare. */
function Shell() {
  return <HomeScreen />;
}

/** Un Back: il listener più recente prima, il primo `true` vince. */
const pressBack = () => {
  for (let i = mockBacks.length - 1; i >= 0; i--) {
    if (mockBacks[i]()) {
      return true;
    }
  }
  return false;
};

describe('il nav laterale montato e fermo', () => {
  let r: ReactTestRenderer | null = null;

  beforeEach(() => {
    mockNavRows = 0;
    mockBacks.length = 0;
    jest.useFakeTimers();
    (globalThis as {fetch?: unknown}).fetch = jest.fn(async () => {
      throw new Error('no network in the test');
    });
  });

  afterEach(() => {
    act(() => r?.unmount());
    r = null;
    jest.useRealTimers();
  });

  async function home() {
    await act(async () => {
      r = create(<Shell />);
    });
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        jest.advanceTimersByTime(20);
      });
    }
  }

  it('le righe del nav si costruiscono una volta al mount', async () => {
    await home();
    expect(mockNavRows).toBe(ROWS);
  });

  it('un Back nella shell non ricostruisce le righe del nav', async () => {
    await home();
    // Back a root: il toast «Premi di nuovo per uscire» è un cambio di stato
    // della shell, nessuna prop del nav cambia.
    mockNavRows = 0;
    act(() => {
      expect(pressBack()).toBe(true);
    });
    expect(mockNavRows).toBe(0);
  });

  it('tre re-render della shell non ricostruiscono le righe del nav', async () => {
    await home();
    for (let i = 1; i <= 3; i++) {
      mockNavRows = 0;
      act(() => {
        r!.update(<Shell />);
      });
      expect(mockNavRows).toBe(0);
    }
  });
});
