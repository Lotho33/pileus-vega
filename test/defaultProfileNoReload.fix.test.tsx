// Regression: pressing OK on "Profilo predefinito" (Impostazioni › Profilo)
// updates AuthProvider's session, so sessionExpired — and with it HomeScreen's
// load() — got a new identity and the mount effect read the plugin list again
// from scratch: rawPlugins went back to null, the spinner replaced the whole
// home, and SettingsScreen (with the ProfilePage on top of it) unmounted and
// came back on the settings root.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {PluginInfo} from '../src/gen/media';

const mockListPlugins = jest.fn();
const mockFetchContinueWatching = jest.fn();
const mockWriteSession = jest.fn();
// How many times the settings page mounted: a reload unmounts it and mounts it
// again from zero.
let mockSettingsMounts = 0;

jest.mock('../src/core/api', () => ({
  mycelium: {
    creds: {jwt: ''},
    setOrigin: jest.fn(),
    setProfile: jest.fn(),
    listPlugins: () => mockListPlugins(),
    listProfiles: jest.fn(async () => [
      {profileId: 'p1', name: 'Uno', pinProtected: false, unlocked: false, preferencesJson: ''},
    ]),
    refreshToken: jest.fn(async () => ({deviceJwt: 'jwt2', expiresAt: 0})),
  },
}));

jest.mock('../src/core/session', () => ({
  emptySession: () => ({
    serverInput: '',
    deviceId: '',
    deviceJwt: '',
    expiresAt: 0,
    lastProfileId: '',
    defaultProfileId: '',
  }),
  readSession: jest.fn(async () => ({
    serverInput: '192.168.1.10',
    deviceId: 'dev',
    deviceJwt: 'jwt',
    // Far enough out to skip the boot refresh: only the session matters here.
    expiresAt: Math.floor(Date.now() / 1000) + 30 * 24 * 3600,
    lastProfileId: 'p1',
    defaultProfileId: 'p1',
  })),
  writeSession: (s: unknown) => mockWriteSession(s),
  uuidV4: () => 'dev',
}));

jest.mock('../src/core/language', () => ({
  loadLanguageMemory: jest.fn(async () => {}),
  setLanguageProfile: jest.fn(),
}));
// setupAfterEnv calls _cancelSave() on the real module: the stub needs it too.
jest.mock('../src/core/metrics', () => ({loadMetrics: jest.fn(async () => {}), _cancelSave: jest.fn()}));
jest.mock('../src/core/recentSearches', () => ({loadRecentSearches: jest.fn(async () => {})}));
jest.mock('../src/core/remote', () => ({
  clearRemoteAccess: jest.fn(),
  setRemoteEnabled: jest.fn(),
  setRemotePlayHandler: jest.fn(),
}));
jest.mock('../src/core/cwOffline', () => ({
  fetchContinueWatching: () => mockFetchContinueWatching(),
  deleteProgress: jest.fn(async () => {}),
}));
jest.mock('../src/core/myList', () => ({
  canSave: () => false,
  myList: {refresh: jest.fn(async () => {}), toggle: jest.fn(async () => ''), contains: () => false},
  myListItemFrom: () => ({}),
  myListMessage: () => '',
  useMyList: () => ({supported: false}),
}));

// Only the shell is under test: every page it stacks is stubbed, the plugin's
// own home prints what it was handed and the settings page counts its mounts.
jest.mock('../src/home/PluginHome', () => {
  const {createElement} = require('react');
  const {Text, View} = require('react-native');
  return {
    PluginHome: ({plugin}: {plugin: {pluginId: string}}) =>
      createElement(View, null, createElement(Text, null, `home:${plugin.pluginId}`)),
  };
});
jest.mock('../src/home/PluginNav', () => {
  const {createElement} = require('react');
  const {Pressable, Text} = require('react-native');
  return {
    PluginNav: ({actions}: {actions: {label: string; onPress: () => void}[]}) =>
      createElement(
        Pressable,
        null,
        actions.map(a =>
          createElement(
            Pressable,
            {key: a.label, accessibilityLabel: `nav:${a.label}`, onPress: a.onPress},
            createElement(Text, null, `nav:${a.label}`),
          ),
        ),
      ),
    prefetchPluginIcons: jest.fn(),
    NAV_IN_MS: 200,
    NAV_OUT_MS: 150,
  };
});
jest.mock('../src/screens/SettingsScreen', () => {
  const {createElement, useEffect} = require('react');
  const {Text, View} = require('react-native');
  return {
    SettingsScreen: () => {
      useEffect(() => {
        mockSettingsMounts += 1;
      }, []);
      return createElement(View, null, createElement(Text, null, 'settings-page'));
    },
  };
});
jest.mock('../src/home/QuickSearch', () => ({QuickSearch: () => null}));
jest.mock('../src/home/MyListScreen', () => ({MyListScreen: () => null}));
jest.mock('../src/home/CalendarScreen', () => ({CalendarScreen: () => null}));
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

import {AuthProvider, useAuth} from '../src/state/auth';
import {HomeScreen} from '../src/screens/HomeScreen';

const plugin = (over: Partial<PluginInfo>): PluginInfo => ({
  pluginId: 'alpha',
  name: 'Alpha',
  version: '1',
  isReady: true,
  capabilities: [],
  catalogs: [{id: 'film', name: 'Film', type: 'movie'} as never],
  statusLabel: 'ready',
  statusDetail: '',
  needsConfig: false,
  reachable: true,
  lastOkUnix: 0,
  ...over,
});

/** Only what this test drives, so AuthState needn't be exported for it. */
type Captured = {setDefaultProfile(profileId: string): Promise<void>};
let captured: Captured | null = null;
const Capture = () => {
  captured = useAuth();
  return null;
};

const text = (r: TestRenderer.ReactTestRenderer) => JSON.stringify(r.toJSON());

describe('setting or un-setting the default profile', () => {
  beforeEach(() => {
    mockListPlugins.mockReset();
    mockFetchContinueWatching.mockReset();
    mockWriteSession.mockReset();
    mockSettingsMounts = 0;
    captured = null;
    mockListPlugins.mockResolvedValue([plugin({})]);
    mockFetchContinueWatching.mockResolvedValue([]);
  });

  it('does not reload the home nor close the settings page', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(
        <AuthProvider>
          <Capture />
          <HomeScreen />
        </AuthProvider>,
      );
    });
    expect(text(r)).toContain('home:alpha');

    // Impostazioni, then the "Profilo predefinito" row inside ProfilePage:
    // un-setting it is a bare setDefaultProfile('').
    const nav = r.root.findAll(n => n.props.accessibilityLabel === 'nav:Impostazioni')[0];
    await act(async () => {
      nav.props.onPress();
    });
    expect(text(r)).toContain('settings-page');
    expect(mockSettingsMounts).toBe(1);
    // Reads so far: the mount, plus the boot's session landing (an empty
    // session is replaced by the one on disk). What must not happen is another
    // one *because of the profile change*.
    const reads = mockListPlugins.mock.calls.length;

    await act(async () => {
      await captured?.setDefaultProfile('');
    });

    // The change did land on the session (otherwise the assertions below would
    // be vacuous), and nothing was read again.
    expect(mockWriteSession).toHaveBeenCalledTimes(1);
    expect(mockWriteSession.mock.calls[0][0].defaultProfileId).toBe('');
    expect(mockListPlugins.mock.calls.length).toBe(reads);
    expect(mockFetchContinueWatching).toHaveBeenCalledTimes(reads);
    expect(mockSettingsMounts).toBe(1);
    const t = text(r);
    expect(t).toContain('settings-page');
    expect(t).toContain('home:alpha');
    await act(async () => {
      r.unmount();
    });
  });

  it('survives a second profile change while the settings page is open', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(
        <AuthProvider>
          <Capture />
          <HomeScreen />
        </AuthProvider>,
      );
    });
    const nav = r.root.findAll(n => n.props.accessibilityLabel === 'nav:Impostazioni')[0];
    await act(async () => {
      nav.props.onPress();
    });
    const reads = mockListPlugins.mock.calls.length;
    // Setting it back (the ConfirmDialog path) goes through the same call.
    await act(async () => {
      await captured?.setDefaultProfile('p1');
    });
    await act(async () => {
      await captured?.setDefaultProfile('');
    });
    expect(mockWriteSession).toHaveBeenCalledTimes(2);
    expect(mockListPlugins.mock.calls.length).toBe(reads);
    expect(mockSettingsMounts).toBe(1);
    expect(text(r)).toContain('settings-page');
    await act(async () => {
      r.unmount();
    });
  });
});
