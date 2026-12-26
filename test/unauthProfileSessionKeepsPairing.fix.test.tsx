// Regression: every RPC carries the device JWT *and* x-profile-id /
// x-profile-session (core/api Credentials.metadata), and mycelium answers
// UNAUTHENTICATED for either one. HomeScreen's load() read that status as
// "the device's token is dead" and called sessionExpired(): the device JWT was
// dropped, the session saved without it and the app fell on the pairing screen
// with "Codice non valido o scaduto. Generane uno nuovo dalla dashboard".
// With a profile session open the refusal can only be the profile's (a PIN
// changed on the phone revokes every device's session on it — the note in
// settings/ProfilePage.tsx), and the way out the app already has is the picker,
// which asks for the PIN again.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {PluginInfo} from '../src/gen/media';
import {GrpcError, GrpcStatus} from '../src/core/grpcWeb';

const mockListPlugins = jest.fn();
const mockFetchContinueWatching = jest.fn();
const mockWriteSession = jest.fn();

jest.mock('../src/core/api', () => ({
  mycelium: {
    // A PIN-protected profile unlocked for this session: the profile session
    // token goes out with every call, beside the device JWT.
    creds: {jwt: 'device-jwt', profileId: 'p1', profileSession: 'profile-session'},
    setOrigin: jest.fn(),
    setProfile: jest.fn(),
    listPlugins: () => mockListPlugins(),
    listProfiles: jest.fn(async () => [
      {profileId: 'p1', name: 'Uno', pinProtected: true, unlocked: true, preferencesJson: ''},
    ]),
    refreshToken: jest.fn(async () => ({deviceJwt: 'device-jwt', expiresAt: 0})),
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
    deviceJwt: 'device-jwt',
    // Far enough out to skip the boot refresh.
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

// Only the shell is under test: the stacked pages are stubbed, the plugin's own
// home prints what it was handed.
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
  const {Pressable, Text, View} = require('react-native');
  return {
    PluginNav: ({actions}: {actions: {label: string; onPress: () => void}[]}) =>
      createElement(
        View,
        null,
        actions.map(a =>
          createElement(
            Pressable,
            {key: a.label, accessibilityLabel: `nav:${a.label}`, onPress: a.onPress},
            createElement(Text, null, a.label),
          ),
        ),
      ),
    prefetchPluginIcons: jest.fn(),
    NAV_IN_MS: 200,
    NAV_OUT_MS: 150,
  };
});
jest.mock('../src/screens/SettingsScreen', () => {
  const {createElement} = require('react');
  const {Text} = require('react-native');
  return {__esModule: true, SettingsScreen: () => createElement(Text, null, 'settings-page')};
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
    AppState: {currentState: 'active', addEventListener: () => ({remove: () => {}}), removeEventListener: () => {}},
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}}), exitApp: jest.fn()}),
    useTVEventHandler: () => {},
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {AuthProvider, useAuth} from '../src/state/auth';
import {HomeScreen} from '../src/screens/HomeScreen';
import {mycelium} from '../src/core/api';

const PLUGIN_SYNC_MS = 15000;

/** Only what these tests read, so AuthState needn't be exported for them. */
type Captured = {
  phase: string;
  session: {deviceJwt: string};
  profile: {profileId: string} | null;
};
let captured: Captured | null = null;
const Capture = () => {
  captured = useAuth() as Captured;
  return null;
};

const syncing: PluginInfo = {
  pluginId: 'alpha',
  name: 'Alpha',
  version: '1',
  isReady: true,
  capabilities: [],
  catalogs: [],
  statusLabel: 'syncing',
  statusDetail: 'Indicizzazione 1200/5000',
  needsConfig: false,
  reachable: true,
  lastOkUnix: 0,
};

const unauth = new GrpcError(GrpcStatus.UNAUTHENTICATED, 'unauthenticated');

const text = (r: TestRenderer.ReactTestRenderer) => JSON.stringify(r.toJSON());

async function mount() {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(
      <AuthProvider>
        <Capture />
        <HomeScreen />
      </AuthProvider>,
    );
  });
  return r;
}

describe('UNAUTHENTICATED on a call that also carries the profile session', () => {
  beforeEach(() => {
    mockListPlugins.mockReset();
    mockFetchContinueWatching.mockReset();
    mockWriteSession.mockReset();
    captured = null;
    mycelium.creds.profileSession = 'profile-session';
    mockListPlugins.mockResolvedValue([syncing]);
    mockFetchContinueWatching.mockResolvedValue([]);
    jest.useFakeTimers({doNotFake: ['setImmediate']});
  });
  afterEach(() => jest.useRealTimers());

  it('con una sessione profilo aperta si torna al picker, senza cancellare il pairing', async () => {
    const r = await mount();
    expect(text(r)).toContain('Sincronizzazione in corso');

    // Il PIN del profilo è stato cambiato dal telefono: il ri-lettore in
    // background (plugin ancora in sincronizzazione) viene rifiutato.
    mockListPlugins.mockRejectedValue(unauth);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(PLUGIN_SYNC_MS + 1000);
    });

    // The picker, which asks the PIN again — not the pairing screen.
    expect(captured?.phase).toBe('profiles');
    expect(captured?.profile).toBeNull();
    // The device is still paired: no session was saved without its JWT.
    expect(captured?.session.deviceJwt).toBe('device-jwt');
    // The device JWT is still attached to the outgoing calls.
    expect(mycelium.creds.jwt).toBe('device-jwt');
    expect(mockWriteSession.mock.calls.map(c => (c[0] as {deviceJwt: string}).deviceJwt)).not.toContain('');
    await act(async () => {
      r.unmount();
    });
  });

  it('senza sessione profilo è il token del dispositivo: si ripaira', async () => {
    mycelium.creds.profileSession = '';
    const r = await mount();
    expect(text(r)).toContain('Sincronizzazione in corso');

    mockListPlugins.mockRejectedValue(unauth);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(PLUGIN_SYNC_MS + 1000);
    });

    expect(captured?.phase).toBe('pairing');
    expect(captured?.session.deviceJwt).toBe('');
    expect(mycelium.creds.jwt).toBe('');
    await act(async () => {
      r.unmount();
    });
  });
});