// Regression (audit: "EpisodePrefetcher tormenta il gRPC"): past 80% the next
// episode of the season is looked up and resolved in the background, and the
// lookup is driven by the same timeupdate effect as everything else (~4 a
// second). maybeStart() only stops when the prefetch *succeeded*: an episode
// with no sources, or a resolve that fails, leaves nothing cached, so the next
// tick asks GetStreams again — forever, for the rest of the episode. And at
// 90% the roll-forward asks GetStreams for the same episode a second time even
// when it is already cached.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// ── the server ────────────────────────────────────────────────────────────
// Every GetStreams (by media id) and ResolveStream (by stream id) is recorded.
// Lazy: the trap runs on property access, after the mock vars exist.
const mockApi: Record<string, unknown> = {};
const mockCalls = {streams: [] as string[], resolves: [] as string[]};
/** Episodes the server answers with an empty source list. */
const mockEmpty: string[] = [];
/** Stream ids whose resolve the server refuses (the episode being played resolves fine). */
const mockResolveFails: string[] = [];

jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: new Proxy({} as Record<string, unknown>, {
    get: (_t, k) => mockApi[String(k)] ?? (async () => ({})),
  }),
}));

interface FakeEngine {
  position: number;
  duration: number;
  fire(type: string): void;
}
const engines: FakeEngine[] = [];
jest.mock('../src/player/engine', () => ({
  PlayerEngine: class {
    private handlers = new Map<string, Array<(arg?: unknown) => void>>();
    // 1400/1800 = 78%: under PREFETCH_THRESHOLD until the ticks move it.
    position = 1400;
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

const mockAuth = {profile: null, session: {deviceId: 'tv-1'}};
jest.mock('../src/state/auth', () => ({useAuth: () => mockAuth}));
jest.mock('../src/core/remote', () => ({
  attachRemotePlayer: () => undefined,
  detachRemotePlayer: () => undefined,
  remoteAccessAsking: () => false,
  remoteChanged: () => undefined,
}));

import {PlayerScreen} from '../src/player/PlayerScreen';
import {queuedOps, resetCwOffline} from '../src/core/cwOffline';
import type {PlayRequest} from '../src/player/session';

const sources = [{id: 'src-ep-1', label: 'Server', quality: '', isLive: false, path: []}];
let sent: string[] = [];

// Episode 1 of 3 playing, so 'ep-2' is the next one of the season.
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

/** Let start() and the promise chains run to the end. */
async function flush() {
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const of = (list: string[], id: string) => list.filter(x => x === id);

describe('the background lookup of the next episode', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;

  beforeEach(() => {
    mockCalls.streams = [];
    mockCalls.resolves = [];
    mockEmpty.length = 0;
    mockResolveFails.length = 0;
    sent = [];
    engines.length = 0;
    resetCwOffline();
    mockApi.creds = {profileId: 'prof'};
    mockApi.getStreams = async (_pluginId: string, mediaId: string) => {
      mockCalls.streams.push(mediaId);
      if (mockEmpty.includes(mediaId)) {
        return [];
      }
      return [{id: `${mediaId}-ita`, label: 'Server', quality: '', isLive: false, path: []}];
    };
    mockApi.resolveStream = async (req: {streamId?: string}) => {
      const streamId = req.streamId ?? '';
      mockCalls.resolves.push(streamId);
      if (mockResolveFails.includes(streamId)) {
        throw new Error('resolve down');
      }
      return {resolvedUrl: 'https://example.test/v.m3u8', httpHeaders: {}, isLive: false, extra: {}};
    };
    mockApi.updateProgress = async (req: {mediaId?: string}) => {
      sent.push(`u ${req.mediaId ?? ''}`);
      return {};
    };
    mockApi.deleteProgress = async () => ({});
  });

  afterEach(() => {
    act(() => r?.unmount());
    r = null;
    mockApi.creds = {profileId: ''};
  });

  /** The player mounted and playing at 78%. */
  async function playing() {
    act(() => {
      r = TestRenderer.create(<PlayerScreen request={request} onExit={() => {}} />);
    });
    await flush();
    act(() => engines[0].fire('playing'));
    await flush();
  }

  /** Play on: each position is one timeupdate tick, 5 s apart. */
  async function ticks(positions: number[]) {
    for (const p of positions) {
      engines[0].position = p;
      act(() => engines[0].fire('timeupdate'));
      await flush();
    }
  }

  it('asks once for an episode with no sources, not on every tick', async () => {
    mockEmpty.push('ep-2');
    await playing();
    // 10 s of playback past 80%: 20 ticks at 4 Hz, staying under 90% so the
    // roll-forward is not what is being measured.
    await ticks(Array.from({length: 20}, (_, i) => 1450 + i * 8));
    expect(of(mockCalls.streams, 'ep-2')).toHaveLength(1);
    expect(of(mockCalls.resolves, 'ep-2-ita')).toHaveLength(0);
  });

  it('asks once when the resolve fails, not on every tick', async () => {
    mockResolveFails.push('ep-2-ita');
    await playing();
    await ticks(Array.from({length: 20}, (_, i) => 1450 + i * 8));
    expect(of(mockCalls.streams, 'ep-2')).toHaveLength(1);
    expect(of(mockCalls.resolves, 'ep-2-ita')).toHaveLength(1);
  });

  it('the 90% roll-forward reuses what was already looked up', async () => {
    await playing();
    // 81%: the prefetch runs. 91%: the roll-forward writes the next row.
    await ticks([1460, 1520, 1580, 1640, 1700]);
    expect(of(mockCalls.streams, 'ep-2')).toHaveLength(1);
    // And the row still carries the next episode's own stream id.
    expect(sent).toContain('u ep-2-ita');
    expect(queuedOps()).toEqual([]);
  });
});