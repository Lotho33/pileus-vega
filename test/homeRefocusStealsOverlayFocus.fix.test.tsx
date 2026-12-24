// Regression (audit: "refocusRow / closeSearch + CarouselRow rubano il focus da
// LivePopup e PlayerScreen"): the shell defers a refocus token by
// REFOCUS_AFTER_HIDE_MS (50 ms) and only closeSearch checked what ended up over
// the row. Two presses open an overlay in that same window and are forgotten:
// a Live result in the quick search (setLive) and "Riproduci" in the card menu
// (getStreams, then setPlayer). 50 ms later the token lands while
// PluginHome is `inactive`, and CarouselRow's focusRequest effect asks for
// TVFocus on a card under the popup / the player, taking the D-pad off it.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// ── the server ────────────────────────────────────────────────────────────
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
let home: any = null;
let search: any = null;
let liveProps: any = null;
let menuProps: any = null;
let playerProps: any = null;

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
jest.mock('../src/details/LivePopup', () => ({
  LivePopup: (p: any) => {
    liveProps = p;
    return null;
  },
}));
jest.mock('../src/components/ContextMenu', () => ({
  __esModule: true,
  ContextMenu: (p: any) => {
    menuProps = p;
    return null;
  },
}));
jest.mock('../src/player/PlayerScreen', () => ({
  PlayerScreen: (p: any) => {
    playerProps = p;
    return null;
  },
}));
jest.mock('../src/details/DetailsScreen', () => ({DetailsScreen: () => null}));
jest.mock('../src/details/MediaInfoPopup', () => ({MediaInfoPopup: () => null}));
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
import {PluginInfo} from '../src/gen/media';

const LIVE_CARD: any = {
  key: 'l1',
  title: 'Live 1',
  open: {
    pluginId: 'p',
    mediaId: 'l1',
    mediaType: 'live',
    isDir: false,
    title: 'Live 1',
    item: {title: 'Live 1', posterUrl: ''},
  },
};
const MOVIE_CARD: any = {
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

describe('a deferred refocus must not reach a covered row', () => {
  let open: TestRenderer.ReactTestRenderer | null = null;

  beforeEach(() => {
    home = null;
    search = null;
    liveProps = null;
    menuProps = null;
    playerProps = null;
    mockApi.creds = {profileId: 'prof'};
    mockApi.listPlugins = async () => [
      PluginInfo.fromPartial({pluginId: 'p', name: 'P', statusLabel: 'ready', catalogs: [{id: 'c'}]}),
    ];
    // "Riproduci" resolves on LAN, i.e. well inside the 50 ms window.
    mockApi.getStreams = async () => [{id: 's1', label: 'LAN'}];
  });
  afterEach(() => {
    if (open) {
      act(() => open?.unmount());
    }
    open = null;
    mockApi.creds = {profileId: ''};
  });

  it('is not asked for focus when a quick-search result opens the Live popup', async () => {
    const r = await mountHome();
    open = r;
    act(() => home.onOpenSearch());
    const token = home.refocus.token;

    // QuickSearch's result press: onClose() then onOpenItem(card) in one tick.
    act(() => {
      search.onClose();
      search.onOpenItem(LIVE_CARD);
    });
    expect(liveProps).not.toBeNull();
    expect(home.inactive).toBe(true);

    await settle();
    // The popup is up: the row must not slide, aim and requestTVFocus under it.
    expect(home.refocus.token).toBe(token);
  });

  it('is not asked for focus when "Riproduci" opens the player', async () => {
    const r = await mountHome();
    open = r;
    act(() => home.onCardMenu(MOVIE_CARD));
    expect(menuProps).not.toBeNull();
    const play = menuProps.actions.find((a: any) => a.label === 'Riproduci');
    expect(play).toBeTruthy();
    const token = home.refocus.token;

    // closeMenu() schedules the token, playFirstSource() opens the player.
    act(() => play.onPress());
    // On LAN getStreams answers inside the 50 ms window, so the player is up
    // and rendered when the deferred refocus lands.
    await act(async () => {});
    expect(playerProps).not.toBeNull();
    expect(home.inactive).toBe(true);

    await settle();
    expect(home.refocus.token).toBe(token);
  });

  it('still takes focus back when the card menu closes on its own', async () => {
    const r = await mountHome();
    open = r;
    act(() => home.onCardMenu(MOVIE_CARD));
    act(() => menuProps.onClose());

    await settle();
    expect(home.refocus.token).toBe(1);
    expect(home.refocus.restore).toBe(true);
    expect(home.inactive).toBe(false);
  });

  it('still takes focus back when the Live popup is closed', async () => {
    const r = await mountHome();
    open = r;
    act(() => home.onOpenSearch());
    act(() => {
      search.onClose();
      search.onOpenItem(LIVE_CARD);
    });
    await settle();
    expect(home.refocus.token).toBe(0);

    act(() => liveProps.onClose());
    await settle();
    expect(home.refocus.token).toBe(1);
    expect(home.refocus.restore).toBe(true);
    expect(home.inactive).toBe(false);
  });

  // The report's other half (an isInactive() guard on CarouselRow's
  // focusRequest effect) is not applied: the token lands 50 ms after the
  // covering view goes away, inside useFocusGate's SETTLE_MS (300 ms) window,
  // so that guard would also drop the refocus a closing popup is supposed to
  // make. The shell is where "something is above the row" is decided.
  it('keeps the refocus the shell sends once the overlay is gone', async () => {
    const r = await mountHome();
    open = r;
    act(() => home.onCardMenu(MOVIE_CARD));
    act(() => menuProps.onClose());
    await settle();
    // A token on an uncovered row still reaches PluginHome's focusRequest.
    expect(home.refocus).toEqual({token: 1, restore: true});
  });
});
