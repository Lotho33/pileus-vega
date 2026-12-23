// Regression: HomeScreen read the plugin list once (load() on mount only), so
// a plugin the server was still syncing kept "Sincronizzazione in corso…" on
// screen for good, even after the server finished.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {PluginInfo} from '../src/gen/media';

const mockListPlugins = jest.fn();
const mockSessionExpired = jest.fn(async () => {});
const mockExitProfile = jest.fn();
const mockAuth = {
  profile: {profileId: 'p1', preferencesJson: ''},
  exitProfile: mockExitProfile,
  sessionExpired: mockSessionExpired,
};

jest.mock('../src/state/auth', () => ({
  useAuth: () => mockAuth,
  errorText: (e: unknown) => String(e),
}));

jest.mock('../src/core/api', () => ({
  mycelium: {
    listPlugins: () => mockListPlugins(),
    getStreams: jest.fn(async () => []),
    deleteProgress: jest.fn(async () => ({})),
    triggerRefresh: jest.fn(async () => ({ok: true, message: ''})),
  },
}));

jest.mock('../src/core/cwOffline', () => ({fetchContinueWatching: jest.fn(async () => [])}));
jest.mock('../src/core/remote', () => ({
  setRemoteEnabled: jest.fn(),
  setRemotePlayHandler: jest.fn(),
}));
jest.mock('../src/core/myList', () => ({
  canSave: () => false,
  myList: {refresh: jest.fn(async () => {}), toggle: jest.fn(async () => ''), contains: () => false},
  myListItemFrom: () => ({}),
  myListMessage: () => '',
  useMyList: () => ({supported: false}),
}));

// Only the shell is under test: every page it stacks is stubbed, and the
// plugin's own home just prints what it was handed.
jest.mock('../src/home/PluginHome', () => {
  const {createElement} = require('react');
  const {Text, View} = require('react-native');
  return {
    PluginHome: ({plugin, catalogs}: {plugin: {pluginId: string}; catalogs: {id: string}[]}) =>
      createElement(
        View,
        null,
        createElement(Text, null, `home:${plugin.pluginId}`),
        catalogs.map(c => createElement(Text, {key: c.id}, `catalog:${c.id}`)),
      ),
  };
});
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
jest.mock('../src/player/PlayerScreen', () => ({PlayerScreen: () => null}));
jest.mock('../src/details/DetailsScreen', () => ({DetailsScreen: () => null}));
jest.mock('../src/details/LivePopup', () => ({LivePopup: () => null}));
jest.mock('../src/details/MediaInfoPopup', () => ({MediaInfoPopup: () => null}));

// kepler's own mocks leave AppState.currentState a jest.fn() and Dimensions
// without a subscription: both would silently break this screen.
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    AppState: {
      currentState: 'active',
      addEventListener: () => ({remove: () => {}}),
      removeEventListener: () => {},
    },
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
    useKeplerBackHandler: () => ({
      addEventListener: () => ({remove: () => {}}),
      exitApp: jest.fn(),
    }),
    useTVEventHandler: () => {},
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {HomeScreen} from '../src/screens/HomeScreen';

const plugin = (over: Partial<PluginInfo>): PluginInfo => ({
  pluginId: 'alpha',
  name: 'Alpha',
  version: '1',
  isReady: true,
  capabilities: [],
  catalogs: [],
  statusLabel: 'ready',
  statusDetail: '',
  needsConfig: false,
  reachable: true,
  lastOkUnix: 0,
  ...over,
});

const syncing = plugin({statusLabel: 'syncing', statusDetail: 'Indicizzazione 1200/5000'});
const ready = plugin({catalogs: [{id: 'film', name: 'Film', type: 'movie'} as never]});

const text = (r: TestRenderer.ReactTestRenderer) => JSON.stringify(r.toJSON());

describe('plugin list while a plugin is syncing', () => {
  beforeEach(() => {
    mockListPlugins.mockReset();
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('reads the list again and drops the syncing message once the server is done', async () => {
    mockListPlugins.mockResolvedValue([syncing]);
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<HomeScreen />);
    });
    expect(text(r)).toContain('Sincronizzazione in corso');
    expect(mockListPlugins).toHaveBeenCalledTimes(1);

    // The server finishes 30 seconds later.
    mockListPlugins.mockResolvedValue([ready]);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60000);
    });

    expect(mockListPlugins.mock.calls.length).toBeGreaterThan(1);
    const t = text(r);
    expect(t).not.toContain('Sincronizzazione in corso');
    expect(t).toContain('home:alpha');
    expect(t).toContain('catalog:film');
  });

  it('keeps the list up between two reads (no spinner over the home)', async () => {
    mockListPlugins.mockResolvedValue([syncing]);
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<HomeScreen />);
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60000);
    });
    // Still the same message: the re-reads happened, the screen never went
    // back to the full-home spinner.
    expect(mockListPlugins.mock.calls.length).toBeGreaterThan(1);
    expect(text(r)).toContain('Sincronizzazione in corso');
  });

  it('reads it once more when the plugin on screen is already ready', async () => {
    mockListPlugins.mockResolvedValue([ready]);
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<HomeScreen />);
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(300000);
    });
    expect(mockListPlugins).toHaveBeenCalledTimes(1);
    expect(text(r)).toContain('catalog:film');
  });
});
