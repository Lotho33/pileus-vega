// Regression (audit: "Il focus viene richiesto a una vista coperta dopo l'apertura
// dalla ricerca rapida"): pressing a quick-search result closes the panel and
// pushes the details page in the same tick, so the row is already inactive when
// closeSearch's +50 ms refocus token lands. Like closePlayer / closeLive /
// closeMenu / closeInfo, closeSearch must not schedule that token when something
// is above: 50 ms later the row would slide, aim and requestTVFocus on a card
// that is under the page just opened.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// ── the server ────────────────────────────────────────────────────────────
let serverPlugins: unknown[] = [];
const mockApi: Record<string, unknown> = {};
jest.mock('../src/core/api', () => ({
  __esModule: true,
  // Lazy: the trap runs on property access, after the mock vars exist.
  mycelium: new Proxy({} as Record<string, unknown>, {get: (_t, k) => mockApi[String(k)]}),
}));
jest.mock('../src/core/cwOffline', () => ({
  __esModule: true,
  fetchContinueWatching: async () => [],
  deleteProgress: async () => {},
}));

// ── the shell's siblings: only HomeScreen's own logic stays real ──────────
// What the shell hands the row and the panel is recorded, so the test reads the
// refocus token and the `inactive` flag the shell itself computed.
let home: any = null;
let search: any = null;
let details: any = null;

jest.mock('../src/home/PluginHome', () => ({
  __esModule: true,
  PluginHome: (p: any) => {
    home = p;
    return null;
  },
}));
jest.mock('../src/home/QuickSearch', () => ({
  __esModule: true,
  QuickSearch: (p: any) => {
    search = p;
    return null;
  },
}));
jest.mock('../src/details/DetailsScreen', () => ({
  __esModule: true,
  DetailsScreen: (p: any) => {
    details = p;
    const R = require('react');
    return R.createElement(R.Fragment, null, `details:${p.target.mediaId}`);
  },
}));
jest.mock('../src/details/LivePopup', () => ({LivePopup: () => null}));
jest.mock('../src/details/MediaInfoPopup', () => ({MediaInfoPopup: () => null}));
jest.mock('../src/player/PlayerScreen', () => ({PlayerScreen: () => null}));
jest.mock('../src/screens/SettingsScreen', () => ({SettingsScreen: () => null}));
jest.mock('../src/search/SearchScreen', () => ({SearchScreen: () => null}));
jest.mock('../src/home/MyListScreen', () => ({MyListScreen: () => null}));
jest.mock('../src/home/CalendarScreen', () => ({CalendarScreen: () => null}));
jest.mock('../src/home/PluginNav', () => ({
  PluginNav: () => null,
  prefetchPluginIcons: () => {},
  NAV_IN_MS: 0,
  NAV_OUT_MS: 0,
}));
jest.mock('../src/core/remote', () => ({setRemoteEnabled: () => {}, setRemotePlayHandler: () => {}}));
const mockAuth = {profile: {profileId: 'prof', preferencesJson: ''}, exitProfile: () => {}, sessionExpired: () => {}};
jest.mock('../src/state/auth', () => ({
  __esModule: true,
  useAuth: () => mockAuth,
  errorText: (e: unknown) => `${e}`,
}));
jest.mock('../src/core/myList', () => ({
  __esModule: true,
  useMyList: () => ({supported: false}),
  myList: {refresh: async () => {}},
  canSave: () => false,
  myListItemFrom: () => null,
  myListMessage: () => '',
}));

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}}), exitApp: () => {}}),
    AppState: {currentState: 'active', addEventListener: () => {}, removeEventListener: () => {}},
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {HomeScreen} from '../src/screens/HomeScreen';
import {useFocusGate} from '../src/core/focus';
import {PluginInfo} from '../src/gen/media';

// A quick-search result: openItem pushes it on the stack (no cw, not live).
const CARD: any = {
  key: 'm1',
  title: 'Movie 1',
  open: {pluginId: 'p', mediaId: 'm1', mediaType: 'movie', isDir: false, title: 'Movie 1'},
};
// REFOCUS_AFTER_HIDE_MS is 50 ms; this waits it out with the real timers.
const settle = () =>
  act(async () => {
    await new Promise<void>(res => {
      setTimeout(() => res(), 150);
    });
  });

async function mountHome() {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<HomeScreen />);
  });
  return r;
}

describe('refocus after the quick search opens a page', () => {
  let open: TestRenderer.ReactTestRenderer | null = null;

  beforeEach(() => {
    home = null;
    search = null;
    details = null;
    serverPlugins = [PluginInfo.fromPartial({pluginId: 'p', name: 'P', statusLabel: 'ready', catalogs: [{id: 'c'}]})];
    mockApi.creds = {profileId: 'prof'};
    mockApi.listPlugins = async () => serverPlugins;
  });
  afterEach(() => {
    if (open) {
      act(() => open?.unmount());
    }
    open = null;
    mockApi.creds = {profileId: ''};
  });

  it('is not asked for focus when the result opens the details page over it', async () => {
    const r = await mountHome();
    open = r;
    act(() => home.onOpenSearch());
    expect(search.open).toBe(true);
    const token = home.refocus.token;

    // QuickSearch.openItem: onClose() then onOpenItem(card) in one tick.
    act(() => {
      search.onClose();
      search.onOpenItem(CARD);
    });
    expect(JSON.stringify(r.toJSON())).toContain('details:m1');
    expect(home.inactive).toBe(true);

    await settle();
    expect(home.refocus.token).toBe(token);
  });

  it('still takes focus back when the panel closes on its own', async () => {
    const r = await mountHome();
    open = r;
    act(() => home.onOpenSearch());
    act(() => search.onClose());

    await settle();
    expect(home.refocus.token).toBe(1);
    expect(home.refocus.restore).toBe(true);
    expect(home.inactive).toBe(false);
  });

  it('still takes focus back when the details page opened that way is closed', async () => {
    const r = await mountHome();
    open = r;
    act(() => home.onOpenSearch());
    act(() => {
      search.onClose();
      search.onOpenItem(CARD);
    });
    // The panel's own window passes with the page still open, then ← closes it.
    await settle();
    expect(home.refocus.token).toBe(0);
    act(() => details.onBack());

    await settle();
    expect(home.refocus.token).toBe(1);
    expect(home.inactive).toBe(false);
  });

  // Why the row-side half of the report's fix (an isInactive() guard on
  // CarouselRow's focusRequest effect) is not applied: the token lands 50 ms
  // after the covering view goes away, inside the gate's SETTLE_MS window, so
  // that guard would also drop the refocus the row is supposed to make.
  it('keeps the row gated after the covering page goes away', async () => {
    let blocked = true;
    let gate!: () => boolean;
    function Probe() {
      gate = useFocusGate(blocked);
      return null;
    }
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<Probe />);
    });
    expect(gate()).toBe(true);
    blocked = false;
    await act(async () => {
      r.update(<Probe />);
    });
    // REFOCUS_AFTER_HIDE_MS: where the shell's refocus token lands.
    await act(async () => {
      await new Promise<void>(res => {
        setTimeout(() => res(), 50);
      });
    });
    expect(gate()).toBe(true);
    act(() => r.unmount());
  });
});
