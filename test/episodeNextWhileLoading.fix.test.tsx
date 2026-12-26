// Regression: ⏭ pressed while the next episode is still loading. goToEpisode()
// latches on the `switching` *state* and calls start() without awaiting it, so
// its finally() drops the latch while the new episode is still resolving and
// opening (phase 'resolving'/'opening', only the «Carico…» spinner on screen).
// On Vega ⏮/⏭ reach the media session, not the JS key handler, so that latch is
// the only barrier: a second press re-steps from reqRef.current, which is
// already the request that is loading — one episode is skipped and a second
// open() runs on the same engine while the first is still pending.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {StreamSource} from '../src/gen/media';

// Which episode's sources the player asked the server for.
const asked: string[] = [];
// The urls open() was called with: one entry per open(), including the ones
// still pending.
const openCalls: string[] = [];
// jest.mock's factory may only reach mock*-named variables.
const mockControls: Array<{next: () => void; previous: () => void}> = [];

jest.mock('../src/core/api', () => {
  const stub: Record<string, (...a: never[]) => Promise<unknown>> = {
    getStreams: async (_pluginId: string, mediaId: string) => {
      asked.push(mediaId);
      return [{id: 'src-' + mediaId, label: 'Server', quality: '', isLive: false, path: []}];
    },
    resolveStream: async (req: {streamId?: string}) => ({
      resolvedUrl: 'https://example.test/' + (req?.streamId ?? '?') + '.m3u8',
      httpHeaders: {},
      isLive: false,
      extra: {},
    }),
  };
  // Every other call the player makes on the way: an empty answer.
  return {mycelium: new Proxy(stub, {get: (t, k) => (typeof k === 'string' && k in t ? t[k] : async () => ({}))})};
});

interface FakeEngine {
  fire(type: string): void;
}
const engines: FakeEngine[] = [];
jest.mock('../src/player/engine', () => ({
  PlayerEngine: class {
    private handlers = new Map<string, Array<(arg?: unknown) => void>>();
    position = 120;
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
    // The remote's media session keys, as attachMediaControls() wires them.
    async attachMediaControls(_instance: unknown, a: {next: () => void; previous: () => void}) {
      mockControls.push(a);
    }
    // A slow server: every open() stays pending, like the 1-3 s of a Fire TV
    // on a WAN — and two of them on the same engine when the latch is down.
    async open(url: string) {
      openCalls.push(url);
      await new Promise(() => {});
    }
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

const tvHandlers: Array<(e: {eventType: string; eventKeyAction: number}) => void> = [];
const dims = {width: 1920, height: 1080, scale: 1, fontScale: 1};
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: (h: (e: {eventType: string; eventKeyAction: number}) => void) => {
      tvHandlers.push(h);
    },
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
    useKeplerAppStateManager: () => ({getComponentInstance: () => null}),
    useWindowDimensions: () => dims,
  };
  // A Proxy, not a spread: the module's exports are lazy getters.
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
import type {PlayRequest} from '../src/player/session';

const sources: StreamSource[] = [{id: 'src-ep-2', label: 'Server', quality: '', isLive: false, path: []}];

// Episode 2 of 4 playing: two more presses of ⏭ have somewhere to go.
const request: PlayRequest = {
  pluginId: 'p',
  streamId: 'src-ep-2',
  sourceLabel: 'Server',
  parentId: 'series',
  title: 'Episodio 2',
  showTitle: 'Serie',
  poster: '',
  plot: '',
  genres: [],
  rating: 0,
  year: 2020,
  seasonNumber: 1,
  episodeNumber: 2,
  startAt: 0,
  isLive: false,
  sources,
  nav: {
    episodes: [
      {id: 'ep-1', title: 'Episodio 1', thumb: '', episodeNumber: 1, seasonNumber: 1},
      {id: 'ep-2', title: 'Episodio 2', thumb: '', episodeNumber: 2, seasonNumber: 1},
      {id: 'ep-3', title: 'Episodio 3', thumb: '', episodeNumber: 3, seasonNumber: 1},
      {id: 'ep-4', title: 'Episodio 4', thumb: '', episodeNumber: 4, seasonNumber: 1},
    ],
    index: 1,
    seasonIds: ['s1'],
    seasonIndex: 0,
    seriesPoster: '',
  },
};

/** Let start() and the episode change's promise chain run to the end. */
async function flush() {
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('⏭ while the next episode is still loading', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;
  // The dialog's focus animation ticks on the real clock and would fire after
  // teardown.
  beforeEach(() => {
    jest.useFakeTimers();
    asked.length = 0;
    openCalls.length = 0;
    mockControls.length = 0;
    tvHandlers.length = 0;
  });
  afterEach(() => {
    act(() => r?.unmount());
    r = null;
    jest.useRealTimers();
  });

  /** The player mounted and playing, with the episode 2 of 4 under it. */
  async function playing() {
    act(() => {
      r = TestRenderer.create(<PlayerScreen request={request} onExit={() => {}} />);
    });
    await flush();
    act(() => engines[0].fire('playing'));
    await flush();
  }

  function texts(): string[] {
    return (r?.root.findAll(n => typeof n.props.children === 'string') ?? []).map(n => n.props.children as string);
  }

  it('ignores a second press until the episode it started playing', async () => {
    await playing();
    expect(mockControls.length).toBe(1);

    // First ⏭: episode 3 is looked up and its open() stays pending.
    act(() => mockControls[0].next());
    await flush();
    expect(asked).toEqual(['ep-3']);
    expect(openCalls).toEqual(['https://example.test/src-ep-2.m3u8', 'https://example.test/src-ep-3.m3u8']);

    // The user thinks it didn't take and presses ⏭ again, while episode 3 is
    // still opening (only the spinner on screen).
    act(() => mockControls[0].next());
    await flush();

    // Episode 3 was not skipped: nothing else was asked for, and the engine
    // was not opened a second time on top of the pending one.
    expect(asked).toEqual(['ep-3']);
    expect(openCalls).toEqual(['https://example.test/src-ep-2.m3u8', 'https://example.test/src-ep-3.m3u8']);

    // Once episode 3 really plays, the next press works again.
    act(() => engines[0].fire('playing'));
    await flush();
    act(() => mockControls[0].next());
    await flush();
    expect(asked).toEqual(['ep-3', 'ep-4']);
    expect(texts().join(' ')).not.toContain('Impossibile cambiare episodio');
  });
});
