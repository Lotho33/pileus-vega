// Regression (audit: "A 90% la serie sparisce da «Continua»"): the roll-forward
// to the next episode removed the current row from Continue Watching even when
// the write for the next episode failed. core/cwOffline.updateProgress rethrows
// everything that is not "server unreachable" (a 5xx, a token that expired
// mid-session, a plugin refusing the mediaId), the screen's .catch(() => {})
// swallowed it and .finally() deleted the row anyway — and progressCleared
// blocks every later save, so the series stayed gone for the whole session.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {StreamSource} from '../src/gen/media';

// ── the server ────────────────────────────────────────────────────────────
// Every Continue Watching write and removal is recorded; FAIL_MEDIA is the one
// the server refuses with a non-offline error.
let sent: string[] = [];
let rows: string[] = [];
let FAIL_MEDIA = '';

// Lazy: the trap runs on property access, after the mock vars exist.
const mockApi: Record<string, unknown> = {};
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: new Proxy({} as Record<string, unknown>, {
    get: (_t, k) => mockApi[String(k)] ?? (async () => ({})),
  }),
}));

interface FakeEngine {
  fire(type: string): void;
}
const engines: FakeEngine[] = [];
jest.mock('../src/player/engine', () => ({
  PlayerEngine: class {
    private handlers = new Map<string, Array<(arg?: unknown) => void>>();
    // 1656/1800 = 92%: past CW_ROLL_FORWARD (0.9) with a next episode in the season.
    position = 1656;
    duration = 1800;
    paused = false;
    lastError = '';
    // The subtitle loop reads cues every 200 ms.
    cues = {textAt: () => ''};
    constructor() {
      engines.push(this as unknown as FakeEngine);
    }
    fire(type: string) {
      this.handlers.get(type)?.forEach(cb => cb());
    }
    async init() {}
    async attachMediaControls() {}
    async open() {}
    async destroy() {}
    on(type: string, cb: (arg?: unknown) => void) {
      const list = this.handlers.get(type) ?? [];
      list.push(cb);
      this.handlers.set(type, list);
      return () => {};
    }
    setRate() {}
    setMuted() {}
    setSurface() {}
    setCaptions() {}
    play() {}
    pause() {}
    seek() {}
    audioTracks() {
      return [];
    }
    textTracks() {
      return [];
    }
    videoTracks() {
      return [];
    }
    get videoSize() {
      return {w: 0, h: 0};
    }
  },
}));

const dims = {width: 1920, height: 1080, scale: 1, fontScale: 1};
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}}), exitApp: () => {}}),
    useKeplerAppStateManager: () => ({getComponentInstance: () => null}),
    useWindowDimensions: () => dims,
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});
jest.mock('@amazon-devices/react-native-w3cmedia', () => ({
  KeplerVideoSurfaceView: (p: object) => require('react').createElement('VideoSurface', p),
  KeplerCaptionsView: () => null,
}));
jest.mock('@amazon-devices/react-native-svg', () => ({SvgXml: () => null}));

const auth = {profile: null, session: {deviceId: 'tv-1'}};
jest.mock('../src/state/auth', () => ({useAuth: () => auth}));
jest.mock('../src/core/remote', () => ({
  attachRemotePlayer: () => undefined,
  detachRemotePlayer: () => undefined,
  remoteAccessAsking: () => false,
  remoteChanged: () => undefined,
}));

import {PlayerScreen} from '../src/player/PlayerScreen';
import {GrpcError, GrpcStatus} from '../src/core/grpcWeb';
import {queuedOps, resetCwOffline} from '../src/core/cwOffline';
import type {PlayRequest} from '../src/player/session';

const sources: StreamSource[] = [{id: 'src-ep-1', label: 'Server', quality: '', isLive: false, path: []}];

// Episode 1 of 3 playing: the season has a next episode, so 90% rolls forward.
const request: PlayRequest = {
  pluginId: 'p',
  streamId: 'src-ep-1',
  sourceLabel: 'Server',
  parentId: 'series',
  title: 'Episodio 1',
  showTitle: 'Serie',
  poster: '',
  plot: '',
  genres: [],
  rating: 0,
  year: 2020,
  seasonNumber: 1,
  episodeNumber: 1,
  startAt: 0,
  isLive: false,
  sources,
  nav: {
    episodes: [
      {id: 'ep-1', title: 'Episodio 1', thumb: '', episodeNumber: 1, seasonNumber: 1},
      {id: 'ep-2', title: 'Episodio 2', thumb: '', episodeNumber: 2, seasonNumber: 1},
      {id: 'ep-3', title: 'Episodio 3', thumb: '', episodeNumber: 3, seasonNumber: 1},
    ],
    index: 0,
    seasonIds: ['s1'],
    seasonIndex: 0,
    seriesPoster: '',
  },
};

/** Let start() and the roll-forward's promise chain run to the end. */
async function flush() {
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('the roll-forward to the next episode', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;

  beforeEach(() => {
    sent = [];
    rows = ['src-ep-1'];
    FAIL_MEDIA = '';
    engines.length = 0;
    resetCwOffline();
    mockApi.creds = {profileId: 'prof'};
    // No stream of its own: the rolled-forward row carries the bare episode id.
    mockApi.getStreams = async () => [];
    mockApi.resolveStream = async () => ({
      resolvedUrl: 'https://example.test/v.m3u8',
      httpHeaders: {},
      isLive: false,
      extra: {},
    });
    mockApi.updateProgress = async (
      req: {mediaId?: string; currentPosition?: number},
      replay = false,
    ) => {
      const mediaId = req.mediaId ?? '';
      const at = `u ${mediaId} ${req.currentPosition ?? 0}${replay ? ' replay' : ''}`;
      sent.push(FAIL_MEDIA === mediaId ? `${at} refused` : at);
      if (FAIL_MEDIA === mediaId) {
        // Not UNAVAILABLE/DEADLINE_EXCEEDED: cwOffline rethrows it.
        throw new GrpcError(GrpcStatus.UNAUTHENTICATED, 'token scaduto');
      }
      if (!rows.includes(mediaId)) {
        rows.push(mediaId);
      }
      return {};
    };
    mockApi.deleteProgress = async (_pluginId: string, mediaId: string) => {
      sent.push(`d ${mediaId}`);
      rows = rows.filter(m => m !== mediaId);
      return {};
    };
  });

  afterEach(() => {
    act(() => r?.unmount());
    r = null;
    mockApi.creds = {profileId: ''};
  });

  /** The player mounted, playing episode 1 at 92% of its duration. */
  async function playing() {
    act(() => {
      r = TestRenderer.create(<PlayerScreen request={request} onExit={() => {}} />);
    });
    await flush();
    act(() => engines[0].fire('playing'));
    await flush();
    act(() => engines[0].fire('timeupdate'));
    await flush();
  }

  it('keeps the current row when the next episode’s write is refused', async () => {
    FAIL_MEDIA = 'ep-2';
    await playing();

    // The roll-forward was attempted, and the server refused it.
    expect(sent).toContain('u ep-2 31 refused');
    // Nothing was removed, and nothing was queued either (the error is not
    // "server unreachable"), so the series is still in «Continua».
    expect(sent.filter(s => s.startsWith('d '))).toEqual([]);
    expect(queuedOps()).toEqual([]);
    expect(rows).toContain('src-ep-1');

    // And it survives the session: progressCleared is latched, so the final
    // save on unmount does not run.
    act(() => r?.unmount());
    r = null;
    expect(rows).toContain('src-ep-1');
  });

  it('still removes the current row once the write landed', async () => {
    await playing();

    expect(sent).toContain('u ep-2 31');
    expect(sent).toContain('d src-ep-1');
    expect(rows).toEqual(['ep-2']);
  });
});