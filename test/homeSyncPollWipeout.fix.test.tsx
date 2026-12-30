// Regression: the silent re-read a not-ready plugin triggers (load(true), every
// PLUGIN_SYNC_MS) ran the error branch of load(): setRawPlugins([]) made the
// shell fall into "Nessun plugin disponibile", which unmounts everything on
// top of the home — Settings (where the plugin gets its credentials), the
// player, the details, La mia lista, Calendario — on the first transient
// network error. A plugin that needs configuring or is in error was re-read
// every 15 s for as long as the app stays open.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {PluginInfo} from '../src/gen/media';
import {GrpcError, GrpcStatus} from '../src/core/grpcWeb';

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
  __esModule: true,
  mycelium: {
    listPlugins: () => mockListPlugins(),
    getStreams: jest.fn(async () => []),
    deleteProgress: jest.fn(async () => ({})),
    triggerRefresh: jest.fn(async () => ({ok: true, message: ''})),
  },
}));

jest.mock('../src/core/cwOffline', () => ({__esModule: true, fetchContinueWatching: jest.fn(async () => [])}));
jest.mock('../src/core/remote', () => ({
  __esModule: true,
  setRemoteEnabled: jest.fn(),
  setRemotePlayHandler: jest.fn(),
}));
jest.mock('../src/core/myList', () => ({
  __esModule: true,
  canSave: () => false,
  myList: {refresh: jest.fn(async () => {}), toggle: jest.fn(async () => ''), contains: () => false},
  myListItemFrom: () => ({}),
  myListMessage: () => '',
  useMyList: () => ({supported: false}),
}));

// Only the shell is under test: every page it stacks is stubbed, except
// Settings, which prints a marker (it is the page that gets wiped).
jest.mock('../src/home/PluginHome', () => {
  const {createElement} = require('react');
  const {Text, View} = require('react-native');
  return {
    __esModule: true,
    PluginHome: ({plugin}: {plugin: {pluginId: string}}) =>
      createElement(View, null, createElement(Text, null, `home:${plugin.pluginId}`)),
  };
});
// The side nav is stubbed down to its action rows: "Impostazioni" is how the
// user reaches the plugin's credentials.
jest.mock('../src/home/PluginNav', () => {
  const {createElement} = require('react');
  const {Pressable, Text, View} = require('react-native');
  return {
    __esModule: true,
    PluginNav: ({actions}: {actions: {label: string; onPress: () => void}[]}) =>
      createElement(
        View,
        null,
        actions.map(a =>
          createElement(
            Pressable,
            {key: a.label, accessibilityLabel: a.label, onPress: a.onPress},
            createElement(Text, null, a.label),
          ),
        ),
      ),
    prefetchPluginIcons: jest.fn(),
    NAV_IN_MS: 200,
    NAV_OUT_MS: 150,
  };
});
jest.mock('../src/home/QuickSearch', () => ({__esModule: true, QuickSearch: () => null}));
jest.mock('../src/home/MyListScreen', () => ({__esModule: true, MyListScreen: () => null}));
jest.mock('../src/home/CalendarScreen', () => ({__esModule: true, CalendarScreen: () => null}));
jest.mock('../src/screens/SettingsScreen', () => {
  const {createElement} = require('react');
  const {Text} = require('react-native');
  return {__esModule: true, SettingsScreen: () => createElement(Text, null, 'settings-open')};
});
jest.mock('../src/search/SearchScreen', () => ({__esModule: true, SearchScreen: () => null}));
jest.mock('../src/player/PlayerScreen', () => ({__esModule: true, PlayerScreen: () => null}));
jest.mock('../src/details/DetailsScreen', () => ({__esModule: true, DetailsScreen: () => null}));
jest.mock('../src/details/LivePopup', () => ({__esModule: true, LivePopup: () => null}));
jest.mock('../src/details/MediaInfoPopup', () => ({__esModule: true, MediaInfoPopup: () => null}));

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

import {HomeScreen} from '../src/screens/HomeScreen';

const PLUGIN_SYNC_MS = 15000;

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
const needsConfig = plugin({needsConfig: true, statusLabel: ''});
const ready = plugin({catalogs: [{id: 'film', name: 'Film', type: 'movie'} as never]});

const down = new GrpcError(GrpcStatus.UNAVAILABLE, 'Server non raggiungibile');

/** A fresh list per read: the server builds new messages every time, and that
 * is what re-arms the home's poll. */
function answer(...ps: PluginInfo[]) {
  mockListPlugins.mockImplementation(async () => ps.map(p => ({...p})));
}

const text = (r: TestRenderer.ReactTestRenderer) => JSON.stringify(r.toJSON());

async function mount() {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<HomeScreen />);
  });
  return r;
}

function press(r: TestRenderer.ReactTestRenderer, label: string) {
  const n = r.root.findAll(x => x.props.accessibilityLabel === label && typeof x.props.onPress === 'function')[0];
  act(() => {
    n.props.onPress();
  });
  return act(async () => {});
}

describe('the silent re-read of a not-ready plugin', () => {
  beforeEach(() => {
    mockListPlugins.mockReset();
    jest.useFakeTimers({doNotFake: ['setImmediate']});
  });
  afterEach(() => jest.useRealTimers());

  it('un errore di rete sul ri-lettore in background non smonta la schermata aperta', async () => {
    answer(syncing);
    const r = await mount();
    expect(text(r)).toContain('Sincronizzazione in corso');
    // Impostazioni → Plugin, aperta sopra la Home per le credenziali.
    await press(r, 'Impostazioni');
    expect(text(r)).toContain('settings-open');

    // Il server non risponde: primo errore transitorio del ri-lettore.
    mockListPlugins.mockRejectedValue(down);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(PLUGIN_SYNC_MS + 1000);
    });

    expect(mockListPlugins.mock.calls.length).toBeGreaterThan(1);
    const t = text(r);
    expect(t).toContain('settings-open');
    // Neither the error page nor its "Riprova" took the place of the home.
    expect(t).not.toContain('Riprova');
    expect(t).toContain('Sincronizzazione in corso');
  });

  it('riprove il ri-lettore dopo un errore transitorio, senza toccare la lista', async () => {
    answer(syncing);
    const r = await mount();
    mockListPlugins.mockRejectedValueOnce(down);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(PLUGIN_SYNC_MS + 1000);
    });
    expect(mockListPlugins.mock.calls.length).toBe(2);
    // The server answers on the next read, with the plugin ready.
    answer(ready);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(PLUGIN_SYNC_MS + 1000);
    });
    expect(mockListPlugins.mock.calls.length).toBe(3);
    expect(text(r)).toContain('home:alpha');
  });

  it('un plugin da configurare viene riletto, ma non ogni 15 s', async () => {
    answer(needsConfig);
    const r = await mount();
    expect(text(r)).toContain('va configurato');
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(PLUGIN_SYNC_MS);
      });
    }
    // 90 s on screen: the read at the mount and a single one after it.
    expect(mockListPlugins).toHaveBeenCalledTimes(2);
    expect(text(r)).toContain('va configurato');
  });

  it.each([
    ['da configurare', needsConfig],
    ['in errore', plugin({statusLabel: 'error', statusDetail: 'sito irraggiungibile'})],
  ])('un plugin %s che torna pronto compare da solo', async (_name, down1) => {
    answer(down1);
    const r = await mount();
    expect(text(r)).not.toContain('home:alpha');
    answer(ready);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(61000);
    });
    expect(text(r)).toContain('home:alpha');
  });
});

// A new server has no plugin: that page offered only "Riprova" and "Cambia
// profilo", said nothing of where plugins come from, and never re-read the
// list on its own. Same for a server that doesn't answer at the first start.
describe('la home senza plugin', () => {
  beforeEach(() => {
    mockListPlugins.mockReset();
    jest.useFakeTimers({doNotFake: ['setImmediate']});
  });
  afterEach(() => jest.useRealTimers());

  const wait = (ms: number) =>
    act(async () => {
      await jest.advanceTimersByTimeAsync(ms);
    });

  it('dice cosa fare, apre Impostazioni e lascia cambiare profilo', async () => {
    answer();
    const r = await mount();
    expect(text(r)).toContain('dashboard di Mycelium');
    const focused = r.root.findAll(x => x.props.hasTVPreferredFocus === true && !!x.props.label);
    expect(focused.map(x => x.props.label)).toEqual(['Riprova']);
    await press(r, 'Cambia profilo');
    expect(mockExitProfile).toHaveBeenCalled();
    await press(r, 'Impostazioni');
    expect(text(r)).toContain('settings-open');
  });

  it('il primo plugin installato fa comparire la home da solo', async () => {
    answer();
    const r = await mount();
    await wait(16000);
    expect(text(r)).toContain('dashboard di Mycelium');
    answer(ready);
    await wait(16000);
    expect(text(r)).toContain('home:alpha');
  });

  it('con le Impostazioni aperte la lista non cambia sotto', async () => {
    answer();
    const r = await mount();
    await press(r, 'Impostazioni');
    answer(ready);
    await wait(60000);
    expect(text(r)).toContain('settings-open');
    expect(mockListPlugins).toHaveBeenCalledTimes(1);
  });

  it('server giù: Impostazioni raggiungibili, l errore resta, e poi torna da sé', async () => {
    mockListPlugins.mockRejectedValue(down);
    const r = await mount();
    expect(text(r)).toContain('Impossibile raggiungere il server');
    expect(text(r)).toContain('Impostazioni');
    await wait(16000);
    expect(mockListPlugins).toHaveBeenCalledTimes(2);
    expect(text(r)).toContain('Impossibile raggiungere il server');
    expect(text(r)).not.toContain('dashboard di Mycelium');
    answer(ready);
    await wait(16000);
    expect(text(r)).toContain('home:alpha');
  });
});
