// Regression (audit: "Rimozione di una voce: la card torna indietro"): the
// home's long-press "Rimuovi dai continua a guardare" has to go through
// core/cwOffline.deleteProgress, the same call the player makes. A direct
// mycelium.deleteProgress leaves whatever was queued for that row behind:
// the replayed heartbeat brings the card back, and with the server still
// down the removal is not queued at all (toast + card back).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// ── the server ────────────────────────────────────────────────────────────
let online = true;
let sent: string[] = [];
let serverRows: unknown[] = [];

const mockApi: Record<string, unknown> = {};
jest.mock('../src/core/api', () => ({
  __esModule: true,
  // Lazy: the trap runs on property access, after the mock vars exist.
  mycelium: new Proxy({} as Record<string, unknown>, {get: (_t, k) => mockApi[String(k)]}),
}));

// ── the shell's siblings: only HomeScreen's own logic stays real ──────────
// Literal paths: babel hoists jest.mock only for those, and the imports below
// run before any other statement.
jest.mock('../src/details/DetailsScreen', () => ({DetailsScreen: () => null}));
jest.mock('../src/details/LivePopup', () => ({LivePopup: () => null}));
jest.mock('../src/details/MediaInfoPopup', () => ({MediaInfoPopup: () => null}));
jest.mock('../src/player/PlayerScreen', () => ({PlayerScreen: () => null}));
jest.mock('../src/screens/SettingsScreen', () => ({SettingsScreen: () => null}));
jest.mock('../src/search/SearchScreen', () => ({SearchScreen: () => null}));
jest.mock('../src/home/MyListScreen', () => ({MyListScreen: () => null}));
jest.mock('../src/home/CalendarScreen', () => ({CalendarScreen: () => null}));
jest.mock('../src/home/QuickSearch', () => ({QuickSearch: () => null}));
jest.mock('../src/home/PluginNav', () => ({
  PluginNav: () => null,
  prefetchPluginIcons: () => {},
  NAV_IN_MS: 0,
  NAV_OUT_MS: 0,
}));
jest.mock('../src/core/remote', () => ({setRemoteEnabled: () => {}, setRemotePlayHandler: () => {}}));
// Stable identities: a fresh object per render would make HomeScreen's `load`
// callback change every time and its mount effect run forever.
const mockAuth = {profile: {profileId: 'prof', preferencesJson: ''}, exitProfile: () => {}, sessionExpired: () => {}};
const mockMyList = {supported: false};
jest.mock('../src/state/auth', () => ({
  __esModule: true,
  useAuth: () => mockAuth,
  errorText: (e: unknown) => `${e}`,
}));
jest.mock('../src/core/myList', () => ({
  __esModule: true,
  useMyList: () => mockMyList,
  myList: {refresh: async () => {}},
  canSave: () => false,
  myListItemFrom: () => null,
  myListMessage: () => '',
}));
// The row's own cards: each CW item is one pressable that opens the menu, so
// the shell's action list — the code under test — stays the real one.
jest.mock('../src/home/PluginHome', () => ({
  __esModule: true,
  PluginHome: (p: any) => {
    const R = require('react');
    const {Pressable} = require('react-native');
    return R.createElement(
      R.Fragment,
      null,
      p.cw.map((it: any) =>
        R.createElement(
          Pressable,
          {
            key: it.mediaId,
            accessibilityLabel: `card:${it.mediaId}`,
            onPress: () =>
              p.onCardMenu({
                key: it.mediaId,
                title: it.title,
                open: {pluginId: it.pluginId, mediaId: it.mediaId, mediaType: 'episode', isDir: false, title: it.title, cw: it},
              }),
          },
          it.title,
        ),
      ),
    );
  },
}));
// The menu's rows without the "opened while OK is held" arm gate.
jest.mock('../src/components/ContextMenu', () => ({
  __esModule: true,
  ContextMenu: (p: any) => {
    const R = require('react');
    const {Pressable} = require('react-native');
    return R.createElement(
      R.Fragment,
      null,
      p.actions.map((a: any) =>
        R.createElement(Pressable, {key: a.label, accessibilityLabel: a.label, onPress: a.onPress}, a.label),
      ),
    );
  },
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
import {GrpcError, GrpcStatus} from '../src/core/grpcWeb';
import {queuedOps, resetCwOffline, updateProgress} from '../src/core/cwOffline';
import {ContinueWatchingItem, PluginInfo} from '../src/gen/media';

const REMOVE = 'Rimuovi dai continua a guardare';
const down = () => new GrpcError(GrpcStatus.UNAVAILABLE, 'down');
const cw = (mediaId: string, title: string) =>
  ContinueWatchingItem.fromPartial({pluginId: 'p', mediaId, title, progressTime: 120, totalTime: 600});

async function mountHome() {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<HomeScreen />);
  });
  return r;
}

function press(r: TestRenderer.ReactTestRenderer, label: string) {
  const b = r.root.find(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
  act(() => {
    b.props.onPress();
  });
}

const shown = (r: TestRenderer.ReactTestRenderer) => JSON.stringify(r.toJSON());

describe('removing a Continue Watching row from the home', () => {
  let open: TestRenderer.ReactTestRenderer | null = null;

  beforeEach(() => {
    online = true;
    sent = [];
    serverRows = [cw('e1', 'Episode 1')];
    resetCwOffline();
    mockApi.creds = {profileId: 'prof'};
    mockApi.listPlugins = async () =>
      [PluginInfo.fromPartial({pluginId: 'p', name: 'P', statusLabel: 'ready', catalogs: [{id: 'c'}]})] as PluginInfo[];
    mockApi.getContinueWatching = async () => {
      if (!online) {
        throw down();
      }
      return serverRows;
    };
    mockApi.updateProgress = async (r: {mediaId?: string; currentPosition?: number}, replay = false) => {
      if (!online) {
        throw down();
      }
      sent.push(`u ${r.mediaId} ${r.currentPosition}${replay ? ' replay' : ''}`);
      serverRows = serverRows.filter(x => (x as ContinueWatchingItem).mediaId !== r.mediaId);
      serverRows.push(cw(r.mediaId ?? '', 'Episode 1'));
      return {};
    };
    mockApi.deleteProgress = async (_p: string, m: string) => {
      if (!online) {
        throw down();
      }
      sent.push(`d ${m}`);
      serverRows = serverRows.filter(x => (x as ContinueWatchingItem).mediaId !== m);
      return {};
    };
  });
  afterEach(() => {
    // Unmount: the rows' fade-out animations must not outlive the test.
    if (open) {
      act(() => open?.unmount());
    }
    open = null;
    mockApi.creds = {profileId: ''};
  });

  it('stays gone at the next refresh when the queued write is replayed', async () => {
    let r = await mountHome();
    open = r;
    expect(shown(r)).toContain('Episode 1');

    // Watched while the server was down: the heartbeat is queued.
    online = false;
    await act(async () => {
      await updateProgress({pluginId: 'p', mediaId: 'e1', currentPosition: 300});
    });
    expect(queuedOps().map(o => o.k)).toEqual(['u']);

    online = true;
    press(r, 'card:e1');
    press(r, REMOVE);
    await act(async () => {});
    expect(sent).toEqual(['d e1']);

    // The next refresh (leaving the player, another profile, reopening).
    act(() => r.unmount());
    r = await mountHome();
    open = r;
    expect(sent).toEqual(['d e1']);
    expect(shown(r)).not.toContain('Episode 1');
  });

  it('is queued while the server is down, so the card does not come back', async () => {
    const r = await mountHome();
    open = r;
    expect(shown(r)).toContain('Episode 1');

    online = false;
    await act(async () => {
      await updateProgress({pluginId: 'p', mediaId: 'e1', currentPosition: 300});
    });

    press(r, 'card:e1');
    press(r, REMOVE);
    await act(async () => {});

    // The removal is in the queue and replaced the pending write for that row.
    expect(queuedOps()).toEqual([{k: 'd', p: 'p', m: 'e1'}]);
    expect(shown(r)).not.toContain('Episode 1');
  });
});