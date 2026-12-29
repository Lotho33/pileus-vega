// The side menu's Video/Musica/Podcast pill, on the real shell.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {CatalogDef, PluginInfo} from '../src/gen/media';

const mockKeys: Array<(e: {eventType: string; eventKeyAction: number}) => void> = [];
const mockBacks: Array<() => boolean> = [];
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
    TVFocusGuideView: (p: Record<string, unknown>) => R.createElement(actual.View, p),
    useTVEventHandler: (fn: (e: {eventType: string; eventKeyAction: number}) => void) => {
      mockKeys.push(fn);
    },
    useKeplerBackHandler: () => ({
      addEventListener: (_: string, fn: () => boolean) => {
        mockBacks.push(fn);
        return {remove: () => void mockBacks.splice(mockBacks.indexOf(fn), 1)};
      },
      exitApp: () => {},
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
jest.mock('../src/audio/AudioHome', () => ({
  __esModule: true,
  AudioHome: (p: {onOpenNav: () => void}) =>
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

import {applyAnimations} from '../src/core/motion';
import {navKindsIn, pillFit} from '../src/home/navKinds';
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

let mockPlugins: PluginInfo[] = [];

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

/** A press on every screen listening, as the remote gives it. */
function key(eventType: string) {
  act(() => {
    // The live handlers: each component registers one, stable, per mount.
    new Set(mockKeys).forEach(fn => fn({eventType, eventKeyAction: 0}));
  });
  return act(async () => {});
}

function back() {
  const fn = mockBacks[mockBacks.length - 1];
  let out = false;
  act(() => {
    out = fn();
  });
  return out;
}

const music = (id: string) => plugin(id, {capabilities: ['music']});
const podcast = (id: string) => plugin(id, {capabilities: ['podcast']});
const video = (n: number) => Array.from({length: n}, (_, i) => plugin(`v${i + 1}`));

describe('pillola Video/Musica/Podcast nel menu', () => {
  let r: TestRenderer.ReactTestRenderer;
  const pill = () => r.root.findAll(n => /^Tipo: /.test(n.props.accessibilityLabel ?? '') && 'onFocus' in n.props)[0];
  const onPill = () => act(() => pill().props.onFocus());
  /** The plugins listed, in order. */
  const rows = () => [
    ...new Set(
      r.root
        .findAll(n => typeof n.props.pluginId === 'string' && typeof n.props.onFocusRow === 'function')
        .map(n => n.props.label as string),
    ),
  ];
  const opened = () =>
    r.root.findAll(n => !!n.props.selected && typeof n.props.onFocusRow === 'function').map(n => n.props.label)[0];
  const isOpen = () => navRow(r, 'Impostazioni').props.focusable === true;
  const start = async (list: PluginInfo[], hiddenPlugins: string[] = []) => {
    mockPlugins = list;
    const plugins = {order: list.map(p => p.pluginId), hiddenPlugins};
    mockProfile = {profileId: 'p1', preferencesJson: JSON.stringify({v: 1, plugins})};
    r = await mount();
    await openNav(r);
  };

  beforeEach(() => {
    mockKeys.length = 0;
    mockBacks.length = 0;
    mockProfile = {profileId: 'p1', preferencesJson: ''};
    jest.useFakeTimers({doNotFake: ['setImmediate']});
    globalThis.fetch = jest.fn(async () => ({status: 404, ok: false})) as unknown as typeof fetch;
  });
  afterEach(() => {
    act(() => r.unmount());
    jest.useRealTimers();
  });

  it('un tipo solo: niente pillola, il menu di prima', async () => {
    await start(video(3));
    expect(pill()).toBeUndefined();
    expect(rows()).toEqual(['V1', 'V2', 'V3']);
  });

  it('tre tipi, 8 e 20 plugin: sotto solo quelli del tipo, nel loro ordine', async () => {
    for (const n of [6, 18]) {
      await start([music('ytm'), ...video(n), podcast('pod')]);
      // The first plugin is the one on screen: its kind.
      expect(pill().props.accessibilityLabel).toBe('Tipo: Musica');
      expect(rows()).toEqual(['YTM']);
      onPill();
      await key('left');
      expect(rows()).toEqual(video(n).map(p => p.name));
      if (n === 6) {
        act(() => r.unmount());
      }
    }
  });

  it('←/→ cambiano la lista senza aprire plugin né chiudere il menu, anche tenuti premuti', async () => {
    await start([...video(2), music('ytm'), podcast('pod')]);
    onPill();
    await key('right');
    expect(rows()).toEqual(['YTM']);
    for (let i = 0; i < 6; i++) {
      await key('right');
    }
    expect(rows()).toEqual(['POD']);
    expect(isOpen()).toBe(true);
    for (let i = 0; i < 6; i++) {
      await key('left');
    }
    expect(rows()).toEqual(['V1', 'V2']);
    expect(opened()).toBe('V1');
    // The open plugin's row, mounted again, must not take the focus.
    expect(r.root.findAll(n => n.props.hasTVPreferredFocus === true)).toHaveLength(0);
    // Nor when ↓ moves on in the list and the rows are drawn again.
    act(() => {
      pill().props.onBlur();
      navRow(r, 'V2').props.onFocus();
    });
    expect(r.root.findAll(n => n.props.hasTVPreferredFocus === true)).toHaveLength(0);
    // Off the pill, → closes as ever.
    await key('right');
    expect(isOpen()).toBe(false);
  });

  it('Indietro chiude e lascia il plugin di prima; la riapertura riparte dal suo tipo', async () => {
    await start([...video(2), music('ytm')]);
    onPill();
    await key('right');
    act(() => {
      pill().props.onBlur();
    });
    expect(back()).toBe(true);
    await act(async () => {});
    expect(isOpen()).toBe(false);
    await openNav(r);
    expect(rows()).toEqual(['V1', 'V2']);
    expect(opened()).toBe('V1');
  });

  it('OK apre; tornando al tipo di prima si riparte dall’ultimo usato', async () => {
    await start([...video(4), music('ytm'), music('altra')]);
    await pick(r, 'V3');
    expect(isOpen()).toBe(false);
    await openNav(r);
    onPill();
    await key('right');
    await pick(r, 'ALTRA');
    await openNav(r);
    expect(opened()).toBe('ALTRA');
    expect(rows()).toEqual(['YTM', 'ALTRA']);
    onPill();
    await key('left');
    // The row OK and ↓ lead to.
    const asked: string[] = [];
    const spy = jest.spyOn(require('../src/core/focus'), 'requestFocus').mockImplementation((v: unknown) => {
      asked.push((v as {props?: {accessibilityLabel?: string}})?.props?.accessibilityLabel ?? '');
      return true;
    });
    act(() => pill().props.onPress());
    spy.mockRestore();
    expect(asked).toEqual(['V3']);
  });

  /** The list as the TV lays it out: its height, and rows of 100. */
  const layout = (view: number) => {
    const {ScrollView} = require('react-native');
    const sv = () => r.root.findAll(n => n.type === ScrollView && !!n.props.onContentSizeChange)[0];
    act(() => sv().props.onLayout({nativeEvent: {layout: {height: view}}}));
    act(() => sv().props.onContentSizeChange(300, rows().length * 100));
    return sv;
  };
  const edges = () =>
    ['up', 'down'].filter(e => r.root.findAll(n => n.props.testID === `nav-more-${e}`).length > 0).join('+');
  const go = (label: string) => act(() => navRow(r, label).props.onFocus());

  it('le frecce dicono da che parte continua la lista', async () => {
    await start(video(8));
    const sv = layout(400);
    expect(edges()).toBe('down');
    go('V5');
    expect(edges()).toBe('up+down');
    // On the way there the scroll events change nothing.
    act(() => sv().props.onScroll({nativeEvent: {contentOffset: {y: 0}}}));
    expect(edges()).toBe('up+down');
    go('V8');
    expect(edges()).toBe('up');
    go('V1');
    expect(edges()).toBe('down');
  });

  it('compaiono e spariscono da sole quando cambia lo spazio', async () => {
    await start(video(4));
    layout(400);
    expect(edges()).toBe('');
    layout(300);
    expect(edges()).toBe('down');
    go('V4');
    expect(edges()).toBe('up');
    layout(400);
    expect(edges()).toBe('');
  });

  it('solo video e podcast: due tipi, → va da uno all’altro', async () => {
    await start([...video(2), podcast('pod')]);
    onPill();
    await key('right');
    expect(pill().props.accessibilityLabel).toBe('Tipo: Podcast');
    expect(rows()).toEqual(['POD']);
    await key('left');
    expect(rows()).toEqual(['V1', 'V2']);
  });

  it('l’ultimo plugin di musica tolto a menu aperto: la pillola sparisce, il fuoco va alla lista', async () => {
    await start([...video(2), music('ytm')]);
    onPill();
    await key('right');
    expect(rows()).toEqual(['YTM']);
    const asked: string[] = [];
    const spy = jest.spyOn(require('../src/core/focus'), 'focusSoon').mockImplementation((get: unknown) => {
      const v = (get as () => {props?: {accessibilityLabel?: string}} | null)();
      asked.push(v?.props?.accessibilityLabel ?? '');
      return () => {};
    });
    const plugins = {order: ['v1', 'v2', 'ytm'], hiddenPlugins: ['ytm']};
    mockProfile = {profileId: 'p1', preferencesJson: JSON.stringify({v: 1, plugins})};
    act(() => r.update(<HomeScreen />));
    await act(async () => {});
    spy.mockRestore();
    expect(pill()).toBeUndefined();
    expect(rows()).toEqual(['V1', 'V2']);
    expect(asked).toEqual(['V1']);
  });

  it('il bianco scorre sul tipo scelto; la lista e i tasti non aspettano', async () => {
    const {Animated} = require('react-native');
    const timing = jest.spyOn(Animated, 'timing');
    const going = () => timing.mock.calls.filter(c => (c[1] as {duration: number}).duration === 180).length;
    await start([...video(2), music('ytm'), podcast('pod')]);
    ['Video', 'Musica', 'Podcast'].forEach((word, i) => {
      const seg = r.root.findAll(
        n => typeof n.type === 'string' && !!n.props.onLayout && n.findAll(x => x.props.children === word).length > 0,
      );
      const last = seg[seg.length - 1];
      act(() => last.props.onLayout({nativeEvent: {layout: {x: i * 100, width: 100}}}));
    });
    onPill();
    timing.mockClear();
    await key('right');
    await key('right');
    // No time has passed: already on the last kind.
    expect(rows()).toEqual(['POD']);
    expect(going()).toBeGreaterThan(0);
    timing.mockClear();
    applyAnimations(false);
    await key('left');
    applyAnimations(true);
    expect(rows()).toEqual(['YTM']);
    expect(going()).toBe(0);
    timing.mockRestore();
  });

  it('un tipo coi plugin tutti nascosti non compare', async () => {
    await start([...video(2), music('ytm'), podcast('pod')], ['pod']);
    onPill();
    await key('right');
    await key('right');
    expect(rows()).toEqual(['YTM']);
  });
});

describe('lo spazio nella pillola', () => {
  const all = navKindsIn([plugin('v'), music('m'), podcast('p')]);
  const need = (f: ReturnType<typeof pillFit>, s: number) =>
    (2.82 + 3.45 + 3.95) * f.font * s + 3 * (2 * f.pad + (f.icon ? f.icon + f.pad : 0));

  it('prima lo spazio, poi le icone, mai parole tagliate', () => {
    expect(all).toEqual(['video', 'music', 'podcast']);
    expect(pillFit(all, 600, 1)).toEqual({pad: 12, icon: 26, font: 24});
    expect(pillFit(all, 410, 1)).toEqual({pad: 8, icon: 26, font: 24});
    expect(pillFit(all, 410, 1.3)).toEqual({pad: 6, icon: 0, font: 24});
    for (const s of [1, 1.15, 1.3, 1.5, 2, 3]) {
      expect(need(pillFit(all, 410, s), s)).toBeLessThanOrEqual(410.001);
    }
  });
});
