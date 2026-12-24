// Regressione: nascondere l'ultimo plugin visibile (o partire con tutti
// nascosti nelle preferenze del profilo) faceva cadere HomeScreen nel suo
// stato vuoto, che smonta PluginNav e SettingsScreen: la TV non aveva più
// alcun modo di aprire Impostazioni per riattivare il plugin.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {CatalogDef, PluginInfo} from '../src/gen/media';

const mockKeys: Array<(e: {eventType: string; eventKeyAction: number}) => void> = [];
let mockExits = 0;
const mockListPlugins = jest.fn(async () => mockPlugins);
const mockExitProfile = jest.fn();
const mockSessionExpired = jest.fn();
const mockRefreshMyList = jest.fn();
const mockMyListState = {supported: false};
/** The profile the auth hook reports; a new identity when its prefs change. */
let mockProfile = {profileId: 'p1', preferencesJson: ''};
/** How the settings page mounted and unmounted: the lockout is that unmount. */
let mockSettingsMounts = 0;
let mockSettingsUnmounts = 0;
/** The auth hook's updateProfile, as PluginPage's "Mostra nella home" calls it. */
let mockUpdateProfile: (p: {preferencesJson: string}) => void = () => {};
/** Rerenders HomeScreen the way the auth context does on a profile update. */
let mockBumpAuth: () => void = () => {};

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const R = require('react');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: Record<string, unknown>) => R.createElement(actual.View, p),
    useTVEventHandler: (fn: (e: {eventType: string; eventKeyAction: number}) => void) => {
      mockKeys.push(fn);
    },
    useKeplerBackHandler: () => ({
      addEventListener: () => ({remove: () => {}}),
      exitApp: () => {
        mockExits += 1;
      },
    }),
    AppState: {currentState: 'active', addEventListener: () => {}, removeEventListener: () => {}},
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {origin: 'http://127.0.0.1:9099', listPlugins: () => mockListPlugins()},
}));
jest.mock('../src/core/cwOffline', () => ({__esModule: true, fetchContinueWatching: async () => []}));
jest.mock('../src/core/remote', () => ({
  __esModule: true,
  setRemoteEnabled: () => {},
  setRemotePlayHandler: () => {},
}));
jest.mock('../src/core/myList', () => ({
  __esModule: true,
  useMyList: () => mockMyListState,
  // Lazy: the factory runs while HomeScreen is imported, before the consts
  // below are initialised.
  myList: {refresh: () => mockRefreshMyList(), contains: () => false, toggle: async () => ({ok: true, message: ''})},
  canSave: () => false,
  myListItemFrom: () => ({}),
  myListMessage: () => '',
}));
jest.mock('../src/state/auth', () => {
  const R = require('react');
  return {
    __esModule: true,
    // Stateful, as the real provider: a written blob re-renders the shell.
    useAuth: () => {
      const [, setTick] = R.useState(0);
      mockBumpAuth = () => setTick((t: number) => t + 1);
      const updateProfile = (p: {preferencesJson: string}) => {
        mockProfile = {...mockProfile, ...p};
        mockBumpAuth();
      };
      mockUpdateProfile = updateProfile;
      return {profile: mockProfile, exitProfile: mockExitProfile, sessionExpired: mockSessionExpired, updateProfile};
    },
    errorText: (e: unknown) => String(e),
  };
});
jest.mock('../src/home/PluginHome', () => ({
  __esModule: true,
  PluginHome: (p: {onOpenNav: () => void}) => {
    const R = require('react');
    const RN = require('react-native');
    return R.createElement(RN.View, {accessibilityLabel: 'home:plugin'}, [
      // ← on the row opens the side nav (its only control here).
      R.createElement(RN.Pressable, {
        key: 'menu',
        accessibilityLabel: 'righe:apri-menu',
        onPress: () => p.onOpenNav(),
      }),
    ]);
  },
}));
// Everything stacked over the home stays out of the probe, settings excepted:
// it is the page whose fate is under test.
jest.mock('../src/home/QuickSearch', () => ({__esModule: true, QuickSearch: () => null}));
jest.mock('../src/home/MyListScreen', () => ({__esModule: true, MyListScreen: () => null}));
jest.mock('../src/home/CalendarScreen', () => ({__esModule: true, CalendarScreen: () => null}));
jest.mock('../src/search/SearchScreen', () => ({__esModule: true, SearchScreen: () => null}));
jest.mock('../src/player/PlayerScreen', () => ({__esModule: true, PlayerScreen: () => null}));
jest.mock('../src/details/DetailsScreen', () => ({__esModule: true, DetailsScreen: () => null}));
jest.mock('../src/details/LivePopup', () => ({__esModule: true, LivePopup: () => null}));
jest.mock('../src/details/MediaInfoPopup', () => ({__esModule: true, MediaInfoPopup: () => null}));
jest.mock('../src/screens/SettingsScreen', () => {
  const R = require('react');
  const RN = require('react-native');
  return {
    __esModule: true,
    // Stands in for Impostazioni › Plugin › "Mostra nella home": one control
    // hides the only plugin, the other brings it back.
    SettingsScreen: () => {
      mockSettingsMounts += 1;
      R.useEffect(
        () => () => {
          mockSettingsUnmounts += 1;
        },
        [],
      );
      return R.createElement(RN.View, null, [
        R.createElement(RN.Pressable, {
          key: 'hide',
          accessibilityLabel: 'settings:hide-last',
          onPress: () =>
            mockUpdateProfile({preferencesJson: JSON.stringify({v: 1, plugins: {hiddenPlugins: ['alpha']}})}),
        }),
        R.createElement(RN.Pressable, {
          key: 'show',
          accessibilityLabel: 'settings:show-all',
          onPress: () => mockUpdateProfile({preferencesJson: ''}),
        }),
      ]);
    },
  };
});

import {HomeScreen} from '../src/screens/HomeScreen';

const catalog = (id: string): CatalogDef => ({
  id,
  name: id,
  type: 'video',
  cacheTtlSeconds: 0,
  sectionKind: 'carousel',
  styleHint: '',
  liveRefreshable: false,
  cardLayout: '',
  disableHeroBackground: false,
});

const mockPlugins: PluginInfo[] = [
  {
    pluginId: 'alpha',
    name: 'ALPHA',
    version: '1.0.0',
    isReady: true,
    capabilities: [],
    catalogs: [catalog('main')],
    statusLabel: 'ready',
    statusDetail: '',
    needsConfig: false,
    reachable: true,
    lastOkUnix: 0,
  },
];

async function mount() {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<HomeScreen />);
  });
  await act(async () => {});
  return r;
}

function press(r: TestRenderer.ReactTestRenderer, label: string) {
  const n = r.root.findAll(x => x.props.accessibilityLabel === label && typeof x.props.onPress === 'function')[0];
  expect(n).toBeDefined();
  act(() => {
    n.props.onPress();
  });
  return act(async () => {});
}

/** Is that control on screen? (The lockout is its absence.) */
function onScreen(r: TestRenderer.ReactTestRenderer, label: string) {
  return r.root.findAll(n => n.props.accessibilityLabel === label).length > 0;
}

describe("nascondere l'ultimo plugin visibile", () => {
  beforeEach(() => {
    mockKeys.length = 0;
    mockExits = 0;
    mockSettingsMounts = 0;
    mockSettingsUnmounts = 0;
    mockProfile = {profileId: 'p1', preferencesJson: ''};
    jest.useFakeTimers({doNotFake: ['setImmediate']});
    globalThis.fetch = jest.fn(async () => ({status: 404, ok: false})) as unknown as typeof fetch;
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('nascondendolo da Impostazioni la pagina resta su schermo', async () => {
    const r = await mount();
    await press(r, 'righe:apri-menu');
    await press(r, 'Impostazioni');
    expect(mockSettingsMounts).toBe(1);

    // PluginPage salva {hiddenPlugins:["alpha"]}: è l'unico plugin.
    await press(r, 'settings:hide-last');

    // La home è vuota, ma Impostazioni resta su schermo: da lì il plugin si
    // riattiva.
    expect(onScreen(r, 'home:plugin')).toBe(false);
    expect(onScreen(r, 'settings:hide-last')).toBe(true);
    expect(mockSettingsMounts - mockSettingsUnmounts).toBe(1);

    // E riattivandolo la home torna.
    await press(r, 'settings:show-all');
    expect(onScreen(r, 'home:plugin')).toBe(true);
  });

  it('a freddo con tutti i plugin nascosti si può aprire Impostazioni', async () => {
    mockProfile = {profileId: 'p1', preferencesJson: JSON.stringify({v: 1, plugins: {hiddenPlugins: ['alpha']}})};
    const r = await mount();
    expect(onScreen(r, 'home:plugin')).toBe(false);
    expect(mockSettingsMounts).toBe(0);

    // Lo stato vuoto ha un controllo che apre Impostazioni (non solo "Riprova"
    // e "Cambia profilo", che non riattivano nulla).
    await press(r, 'Impostazioni');
    expect(mockSettingsMounts).toBe(1);
    expect(onScreen(r, 'settings:hide-last')).toBe(true);
  });
});
