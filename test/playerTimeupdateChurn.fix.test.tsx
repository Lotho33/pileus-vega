// Regression (audit: "re-render completo di PlayerScreen ad ogni timeupdate"):
// the player's root state moves on every timeupdate (~4/s), so whatever the
// render body does per tick is done ~4 times a second even with nothing on
// screen. Two of those things are pure waste: parseSubtitleStyle(),
// parsePreferredLanguage() and parseAutoplay() re-JSON.parse the profile's preferences on every
// render, and the hardware TV handler is an inline arrow, which Kepler
// re-registers on every render (useTVEventHandler's effect deps are [cb]).
// Measured here over 40 ticks (10 s of playback): the profile is parsed once
// per change of its text, and the native listener is never re-added.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {StreamSource} from '../src/gen/media';

// Read lazily inside the mock factories: they run while the imports below are
// still being evaluated.
const churn = {prefsParses: 0, tvAdded: 0, tvRemoved: 0};
const live: Array<(e: {eventType: string; eventKeyAction: number}) => void> = [];

const PREFS = '{"v":1,"CHURN_MARK":1,"subtitles":{"fontSize":30}}';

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

interface FakeEngine {
  position: number;
  duration: number;
  fire(type: string): void;
}
const engines: FakeEngine[] = [];
jest.mock('../src/player/engine', () => ({
  PlayerEngine: class {
    private handlers = new Map<string, Array<(arg?: unknown) => void>>();
    position = 600;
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
  const {useEffect: useReactEffect} = require('react');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    // As on device (Libraries/TV/useTVEventHandler.js): the effect's deps are
    // [handleEvent], so a new callback identity removes and re-adds the
    // hardware listener.
    useTVEventHandler: (cb: (e: {eventType: string; eventKeyAction: number}) => void) => {
      useReactEffect(() => {
        churn.tvAdded++;
        live.push(cb);
        return () => {
          churn.tvRemoved++;
          const i = live.indexOf(cb);
          if (i >= 0) {
            live.splice(i, 1);
          }
        };
      }, [cb]);
    },
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
    useKeplerAppStateManager: () => ({getComponentInstance: () => null}),
    useWindowDimensions: () => dims,
    Platform: {...actual.Platform, OS: 'web'},
  };
  // A Proxy, not a spread: the module's exports are lazy getters.
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

jest.mock('@amazon-devices/react-native-w3cmedia', () => ({
  KeplerVideoSurfaceView: (p: object) => require('react').createElement('VideoSurface', p),
  KeplerCaptionsView: () => null,
}));
jest.mock('@amazon-devices/react-native-svg', () => ({SvgXml: () => null}));

const mockAuth = {profile: {preferencesJson: PREFS}, session: {deviceId: 'tv-1'}};
jest.mock('../src/state/auth', () => ({useAuth: () => mockAuth}));
jest.mock('../src/core/remote', () => ({
  attachRemotePlayer: () => undefined,
  detachRemotePlayer: () => undefined,
  remoteAccessAsking: () => false,
  remoteChanged: () => undefined,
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
      {id: 'ep-3', title: 'Episodio 3', thumb: '', episodeNumber: 3, seasonNumber: 1},
    ],
    index: 1,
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

describe('the player under a 4 Hz timeupdate', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;
  let parseSpy: jest.SpyInstance | null = null;
  beforeEach(() => {
    churn.prefsParses = 0;
    churn.tvAdded = 0;
    churn.tvRemoved = 0;
    live.length = 0;
    engines.length = 0;
    parseSpy = jest.spyOn(JSON, 'parse');
  });
  afterEach(() => {
    act(() => r?.unmount());
    r = null;
    parseSpy?.mockRestore();
  });

  /** The player mounted and playing. */
  async function playing() {
    act(() => {
      r = TestRenderer.create(<PlayerScreen request={request} onExit={() => {}} />);
    });
    await flush();
    act(() => engines[0].fire('playing'));
    await flush();
  }

  /** 40 timeupdate ticks: 10 s of playback at 4 Hz. */
  async function ticks(n: number) {
    for (let i = 0; i < n; i++) {
      engines[0].position = 600 + i;
      act(() => engines[0].fire('timeupdate'));
    }
    await flush();
  }

  const prefsParses = () =>
    (parseSpy?.mock.calls ?? []).filter(c => typeof c[0] === 'string' && c[0].includes('CHURN_MARK')).length;

  it('parses the profile preferences once, not on every tick', async () => {
    await playing();
    await ticks(40);
    expect(prefsParses()).toBeLessThanOrEqual(3);
  });

  it('never re-registers the hardware TV listener while playing', async () => {
    await playing();
    const mounted = churn.tvAdded;
    await ticks(40);
    expect(churn.tvAdded).toBe(mounted);
    expect(churn.tvRemoved).toBe(0);
  });

  it('keeps the info panel quiet while it is open', async () => {
    await playing();
    const before = churn.tvAdded;
    act(() => live[live.length - 1]({eventType: 'info', eventKeyAction: 0}));
    await flush();
    // The panel mounted (it registers a handler of its own). Loading its
    // details is a real state change, so it may re-register once; the baseline
    // is taken once that has settled.
    expect(churn.tvAdded).toBeGreaterThan(before);
    const added = churn.tvAdded;
    const removed = churn.tvRemoved;
    await ticks(40);
    expect(churn.tvAdded).toBe(added);
    expect(churn.tvRemoved).toBe(removed);
  });
});
