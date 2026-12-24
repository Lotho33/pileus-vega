// Regression: a plugin that is not ready left the side nav drawn open and
// focusable while navOpen was already false — HomeScreen passed
// closing={!navOpen && ready} — so → could not close it, focus stayed trapped
// in it and Back left the app instead.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {CatalogDef, PluginInfo} from '../src/gen/media';

const mockGuides: Array<Record<string, unknown>> = [];
const mockKeys: Array<(e: {eventType: string; eventKeyAction: number}) => void> = [];
const mockBacks: Array<() => boolean> = [];
let mockExits = 0;
const mockListPlugins = jest.fn(async () => mockPlugins);
// Stable identities: HomeScreen keys its load effect on sessionExpired, and
// a fresh function per render makes it refetch forever.
const mockExitProfile = jest.fn();
const mockSessionExpired = jest.fn();
const mockRefreshMyList = jest.fn();
const mockMyListState = {supported: false};
/** The profile the auth hook reports; replaced (new identity) when its
 * preferences change, as a profile update does. */
let mockProfile = {profileId: 'p1', preferencesJson: ''};

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const R = require('react');
  const over: Record<string, unknown> = {
    // Keeps the focus-trap props readable: the real one traps focus inside
    // the panel while it is open.
    TVFocusGuideView: (p: Record<string, unknown>) => {
      mockGuides.push(p);
      return R.createElement(actual.View, p);
    },
    useTVEventHandler: (fn: (e: {eventType: string; eventKeyAction: number}) => void) => {
      mockKeys.push(fn);
    },
    useKeplerBackHandler: () => ({
      addEventListener: (_: string, fn: () => boolean) => {
        mockBacks.push(fn);
        return {remove: () => void mockBacks.splice(mockBacks.indexOf(fn), 1)};
      },
      exitApp: () => {
        mockExits += 1;
      },
    }),
    AppState: {currentState: 'active', addEventListener: () => {}, removeEventListener: () => {}},
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  // A Proxy, not a spread: the module's exports are lazy getters.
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
  // No phone asking for the remote: the shell leaves the keys to itself.
  remoteAccessAsking: () => false,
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
jest.mock('../src/state/auth', () => ({
  __esModule: true,
  // A new profile object when the prefs change (the shell memoises on it),
  // stable handlers.
  useAuth: () => ({profile: mockProfile, exitProfile: mockExitProfile, sessionExpired: mockSessionExpired}),
  errorText: (e: unknown) => String(e),
}));
// The rows behind the nav: only "open the side nav" matters here.
jest.mock('../src/home/PluginHome', () => ({
  __esModule: true,
  PluginHome: (p: {onOpenNav: () => void}) =>
    require('react').createElement(require('react-native').Pressable, {
      accessibilityLabel: 'righe:apri-menu',
      onPress: () => p.onOpenNav(),
    }),
}));
// Everything stacked over the home stays out of the probe.
jest.mock('../src/home/QuickSearch', () => ({__esModule: true, QuickSearch: () => null}));
jest.mock('../src/home/MyListScreen', () => ({__esModule: true, MyListScreen: () => null}));
jest.mock('../src/home/CalendarScreen', () => ({__esModule: true, CalendarScreen: () => null}));
jest.mock('../src/screens/SettingsScreen', () => ({__esModule: true, SettingsScreen: () => null}));
jest.mock('../src/search/SearchScreen', () => ({__esModule: true, SearchScreen: () => null}));
jest.mock('../src/player/PlayerScreen', () => ({__esModule: true, PlayerScreen: () => null}));
jest.mock('../src/details/DetailsScreen', () => ({__esModule: true, DetailsScreen: () => null}));
jest.mock('../src/details/LivePopup', () => ({__esModule: true, LivePopup: () => null}));
jest.mock('../src/details/MediaInfoPopup', () => ({__esModule: true, MediaInfoPopup: () => null}));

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

const plugin = (pluginId: string, over: Partial<PluginInfo> = {}): PluginInfo => ({
  pluginId,
  name: pluginId.toUpperCase(),
  version: '1.0.0',
  isReady: true,
  capabilities: [],
  catalogs: [catalog('main')],
  statusLabel: 'ready',
  statusDetail: '',
  needsConfig: false,
  reachable: true,
  lastOkUnix: 0,
  ...over,
});

// ALPHA usable, BETA in error: picking BETA leaves the home with nothing
// behind the nav (isPluginReady: no catalogs, statusLabel 'error').
const mockPlugins = [plugin('alpha'), plugin('beta', {statusLabel: 'error', statusDetail: 'irraggiungibile', catalogs: []})];

async function mount() {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<HomeScreen />);
  });
  await act(async () => {});
  return r;
}

/** A nav row of the side panel (its Pressable carries focusable). */
function navRow(r: TestRenderer.ReactTestRenderer, label: string) {
  return r.root.findAll(n => n.props.accessibilityLabel === label && 'focusable' in n.props)[0];
}

function press(r: TestRenderer.ReactTestRenderer, label: string) {
  const n = r.root.findAll(x => x.props.accessibilityLabel === label && typeof x.props.onPress === 'function')[0];
  act(() => {
    n.props.onPress();
  });
  return act(async () => {});
}

/** ← at the row's edge: the home opens the side nav. */
function openNav(r: TestRenderer.ReactTestRenderer) {
  return press(r, 'righe:apri-menu');
}

function pick(r: TestRenderer.ReactTestRenderer, label: string) {
  return press(r, label);
}

function key(r: TestRenderer.ReactTestRenderer, eventType: string) {
  const fn = mockKeys[mockKeys.length - 1];
  act(() => {
    fn({eventType, eventKeyAction: 0});
  });
  return act(async () => {});
}

function back(r: TestRenderer.ReactTestRenderer) {
  const fn = mockBacks[mockBacks.length - 1];
  let out = false;
  act(() => {
    out = fn();
  });
  return out;
}

/** The focus trap as the panel last rendered it. */
function trap() {
  return mockGuides[mockGuides.length - 1];
}

describe('side nav over a plugin that is not ready', () => {
  beforeEach(() => {
    mockGuides.length = 0;
    mockKeys.length = 0;
    mockBacks.length = 0;
    mockExits = 0;
    mockProfile = {profileId: 'p1', preferencesJson: ''};
    // Fake timers for the app's own ones (focus, toast), but async act()
    // drives itself with setImmediate: faking it makes it never flush.
    jest.useFakeTimers({doNotFake: ['setImmediate']});
    // The plugin icons: 404, no icon, nothing to await.
    globalThis.fetch = jest.fn(async () => ({status: 404, ok: false})) as unknown as typeof fetch;
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('scelto dalla barra: il plugin spento chiude la barra, non la lascia aperta', async () => {
    const r = await mount();
    await openNav(r);
    expect(navRow(r, 'BETA').props.focusable).toBe(true);

    await pick(r, 'BETA');
    // The bar is out (navOpen false) and BETA has no catalogs: it must not be
    // drawn open, and must not keep the focus trap.
    expect(navRow(r, 'BETA').props.focusable).toBe(false);
    expect(trap().trapFocusRight).toBe(false);
    // → on a closed bar has nothing to close, and nothing is left focusable
    // inside the panel.
    await key(r, 'right');
    expect(navRow(r, 'BETA').props.focusable).toBe(false);
    expect(mockExits).toBe(0);
  });

  it('spento all\'avvio: si parte senza la barra aperta sul messaggio', async () => {
    // The profile's order puts the plugin in error first.
    mockProfile = {profileId: 'p1', preferencesJson: JSON.stringify({v: 1, plugins: {order: ['beta', 'alpha']}})};
    const r = await mount();
    expect(navRow(r, 'BETA').props.focusable).toBe(false);
    expect(trap().trapFocusRight).toBe(false);
    // Back leaves the app only as the documented root Back does.
    back(r);
    back(r);
    expect(mockExits).toBe(1);
  });

  it('barra aperta su un plugin spento: → e Back la chiudono', async () => {
    const r = await mount();
    await openNav(r);
    // Preferenze plugin (dentro Impostazioni) nasconde il plugin in uso: la
    // barra resta aperta e il plugin dietro diventa un altro, spento.
    mockProfile = {profileId: 'p1', preferencesJson: JSON.stringify({v: 1, plugins: {hiddenPlugins: ['alpha']}})};
    act(() => {
      r.update(<HomeScreen />);
    });
    expect(navRow(r, 'BETA').props.focusable).toBe(true);

    await key(r, 'right');
    expect(navRow(r, 'BETA').props.focusable).toBe(false);
    expect(mockExits).toBe(0);

    // Same state, closed with Back instead of →.
    mockProfile = {profileId: 'p1', preferencesJson: ''};
    act(() => {
      r.update(<HomeScreen />);
    });
    await openNav(r);
    mockProfile = {profileId: 'p1', preferencesJson: JSON.stringify({v: 1, plugins: {hiddenPlugins: ['alpha']}})};
    act(() => {
      r.update(<HomeScreen />);
    });
    expect(navRow(r, 'BETA').props.focusable).toBe(true);
    expect(back(r)).toBe(true);
    expect(navRow(r, 'BETA').props.focusable).toBe(false);
    expect(mockExits).toBe(0);
  });

  it('plugin spento all\'avvio: la pagina d\'errore ha un controllo su cui focusare', async () => {
    mockProfile = {profileId: 'p1', preferencesJson: JSON.stringify({v: 1, plugins: {order: ['beta', 'alpha']}})};
    const r = await mount();
    // PluginHome needs a ready plugin, so the message is all that is on
    // screen and the panel is closed: nothing else can take the focus.
    expect(navRow(r, 'BETA').props.focusable).toBe(false);
    await press(r, 'Menu plugin');
    expect(trap().trapFocusRight).toBe(true);
    expect(navRow(r, 'BETA').props.focusable).toBe(true);
    expect(mockExits).toBe(0);
  });
});