// Regression (audit: "ogni evento tracks ri-renderizza tutto il player anche
// quando la lista track è identica"): the 'tracks' handler re-reads the four
// getters and passes their result straight to the setters. The engine builds
// new arrays and new objects on every call (shakaEngine.ts audioTracks/
// textTracks/videoTracks/videoSize), so Shaka's variantchanged + adaptation +
// trackschanged + textchanged — two events per quality switch — each replaced
// the whole state with a byte-identical copy: a full re-render of PlayerScreen,
// the effect keyed on [audio, text] firing, and one remoteChanged() per event.
// Here: 10 events with identical tracks must cost no render, no remoteChanged()
// and one read per getter.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {StreamSource} from '../src/gen/media';

// Counted from inside the mock factories, which run at import time; the
// counters are only touched once the screen mounts.
const churn = {renders: 0, remote: 0, audioGets: 0, textGets: 0, videoGets: 0, sizeGets: 0};
/** What the engine answers now: flipped by a test to make a track list change. */
const engineState = {audio: [{id: 'a0', label: 'Italiano', language: 'it', active: true}]};

jest.mock('../src/core/api', () => {
  const stub: Record<string, (...a: never[]) => Promise<unknown>> = {
    getStreams: async (_pluginId: string, mediaId: string) => [
      {id: 'src-' + mediaId, label: 'Server', quality: '', isLive: false, path: []},
    ],
    resolveStream: async () => ({
      resolvedUrl: 'https://example.test/v.m3u8',
      httpHeaders: {},
      isLive: false,
      extra: {},
    }),
  };
  return {mycelium: new Proxy(stub, {get: (t, k) => (typeof k === 'string' && k in t ? t[k] : async () => ({}))})};
});

const engines: Array<{fire(type: string): void}> = [];
jest.mock('../src/player/engine', () => ({
  PlayerEngine: class {
    private handlers = new Map<string, Array<(arg?: unknown) => void>>();
    position = 600;
    duration = 1800;
    paused = false;
    lastError = '';
    cues = {textAt: () => ''};
    constructor() {
      engines.push(this as any);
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
    selectAudio() {}
    selectText() {}
    // The engine's own getters: a new array, a new object, every call.
    audioTracks() {
      churn.audioGets++;
      return engineState.audio.map(t => ({...t}));
    }
    textTracks() {
      churn.textGets++;
      return [];
    }
    videoTracks() {
      churn.videoGets++;
      return [];
    }
    get videoSize() {
      churn.sizeGets++;
      return {w: 1280, h: 720};
    }
  },
}));

const dims = {width: 1920, height: 1080, scale: 1, fontScale: 1};
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => undefined,
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
    useKeplerAppStateManager: () => ({getComponentInstance: () => null}),
    useWindowDimensions: () => dims,
    Platform: {...actual.Platform, OS: 'web'},
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

jest.mock('@amazon-devices/react-native-w3cmedia', () => ({
  KeplerVideoSurfaceView: (p: object) => require('react').createElement('VideoSurface', p),
  KeplerCaptionsView: () => null,
}));
jest.mock('@amazon-devices/react-native-svg', () => ({SvgXml: () => null}));

// Every re-render of the screen re-invokes Presence (its parent re-renders),
// so its call count is the screen's render count.
jest.mock('../src/components/Motion', () => {
  const actual = jest.requireActual('../src/components/Motion');
  const over: Record<string, unknown> = {
    Presence: (p: any) => {
      churn.renders++;
      return p.children ?? null;
    },
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

const mockAuth = {profile: {preferencesJson: '{"v":1}'}, session: {deviceId: 'tv-1'}};
jest.mock('../src/state/auth', () => ({useAuth: () => mockAuth}));
jest.mock('../src/core/remote', () => ({
  attachRemotePlayer: () => undefined,
  detachRemotePlayer: () => undefined,
  remoteAccessAsking: () => false,
  remoteChanged: () => {
    churn.remote++;
  },
}));

import {PlayerScreen} from '../src/player/PlayerScreen';
import type {PlayRequest} from '../src/player/session';

const sources: StreamSource[] = [{id: 'src-ep-2', label: 'Server', quality: '', isLive: false, path: []}];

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
    ],
    index: 1,
    seasonIds: ['s1'],
    seasonIndex: 0,
    seriesPoster: '',
  },
};

async function flush() {
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('the player under identical "tracks" events', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;
  beforeEach(() => {
    churn.renders = 0;
    churn.remote = 0;
    churn.audioGets = 0;
    churn.textGets = 0;
    churn.videoGets = 0;
    churn.sizeGets = 0;
    engineState.audio = [{id: 'a0', label: 'Italiano', language: 'it', active: true}];
    engines.length = 0;
  });
  afterEach(() => {
    act(() => r?.unmount());
    r = null;
  });

  async function playing() {
    act(() => {
      r = TestRenderer.create(<PlayerScreen request={request} onExit={() => {}} />);
    });
    await flush();
    act(() => engines[0].fire('playing'));
    await flush();
  }

  it('re-renders nothing on 10 events with identical tracks', async () => {
    await playing();
    // One first event: the state really starts empty, so it changes once.
    act(() => engines[0].fire('tracks'));
    await flush();
    const renders = churn.renders;
    const remote = churn.remote;
    for (let i = 0; i < 10; i++) {
      act(() => engines[0].fire('tracks'));
    }
    await flush();
    console.log(`MEASURE renders ${churn.renders - renders} remoteChanged ${churn.remote - remote}`);
    expect(churn.renders).toBe(renders);
    expect(churn.remote).toBe(remote);
  });

  it('reads each getter once per event, not seven times', async () => {
    await playing();
    for (let i = 0; i < 10; i++) {
      act(() => engines[0].fire('tracks'));
    }
    await flush();
    expect(churn.audioGets).toBe(10);
    expect(churn.textGets).toBe(10);
    expect(churn.videoGets).toBe(10);
    expect(churn.sizeGets).toBe(10);
  });

  it('still re-renders when the tracks really change', async () => {
    await playing();
    const renders = churn.renders;
    engineState.audio = [
      {id: 'a0', label: 'Italiano', language: 'it', active: true},
      {id: 'a1', label: 'English', language: 'en', active: false},
    ];
    act(() => engines[0].fire('tracks'));
    await flush();
    expect(churn.renders).toBeGreaterThan(renders);
    // And the new list reaches the phone.
    expect(churn.remote).toBeGreaterThan(0);
  });
});
