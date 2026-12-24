// Regression: the auto-advance latch (autoAdvanced) is raised *before*
// goToEpisode() runs (PlayerScreen's 'ended' handler and the countdown
// effect), and goToEpisode() only lowers it on the success path. A switch
// whose GetStreams fails (a transient RPC/5xx) lands in the catch, which
// shows «Impossibile cambiare episodio» without touching the latch: after
// «Riprova» the episode plays again, but when it ends nothing advances any
// more — for the rest of the session.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {StreamSource} from '../src/gen/media';

// getStreams is the observable: goToEpisode() asks the server for the episode
// it is moving to, so its media id says whether it tried again.
const asked: string[] = [];
// Episode 3's first lookup fails (the NAS/LAN blip), later ones work.
// ("mock" prefix: jest.mock's factory may only reach mock*-named variables.)
let mockEp3Failures = 1;
jest.mock('../src/core/api', () => {
  const stub: Record<string, (...a: never[]) => Promise<unknown>> = {
    getStreams: async (_pluginId: string, mediaId: string) => {
      asked.push(mediaId);
      if (mediaId === 'ep-3' && mockEp3Failures-- > 0) {
        throw new Error('RPC indisponibile');
      }
      return [{id: 'src-' + mediaId, label: 'Server', quality: '', isLive: false, path: []}];
    },
    resolveStream: async () => ({
      resolvedUrl: 'https://example.test/v.m3u8',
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

// Episode 2 of 3 playing: there is a next one.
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

/** Let start() and the episode change's promise chain run to the end. */
async function flush() {
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('an episode switch that fails', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;
  // The dialog's focus animation ticks on the real clock and would fire after
  // teardown.
  beforeEach(() => {
    jest.useFakeTimers();
    asked.length = 0;
    engines.length = 0;
    tvHandlers.length = 0;
    mockEp3Failures = 1;
  });
  afterEach(() => {
    act(() => r?.unmount());
    r = null;
    jest.useRealTimers();
  });

  /** The player mounted and playing, with the episode 2 of 3 under it. */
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

  /** Press a dialog button by its label. */
  function press(label: string) {
    const b = r?.root.findAll(n => n.props.accessibilityLabel === label)[0];
    expect(b).toBeTruthy();
    act(() => {
      b?.props.onPress();
    });
  }

  it('still auto-advances after a failed switch and «Riprova»', async () => {
    await playing();

    // Episode 2 ends: the switch to episode 3 fails (RPC indisponibile).
    act(() => engines[0].fire('ended'));
    await flush();
    expect(asked).toEqual(['ep-3']);
    expect(texts().join(' ')).toContain('Impossibile cambiare episodio');

    // «Riprova» replays episode 2, which ends again: episode 3 must be tried.
    press('Riprova');
    await flush();
    act(() => engines[engines.length - 1].fire('playing'));
    await flush();
    act(() => engines[engines.length - 1].fire('ended'));
    await flush();

    expect(asked.filter(id => id === 'ep-3').length).toBeGreaterThanOrEqual(2);
  });
});
