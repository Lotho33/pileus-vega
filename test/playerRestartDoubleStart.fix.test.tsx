// Regression: start() has no in-flight latch. "Riavvia" (restartPlayer) drops
// engine.current to null and awaits old.destroy() while the phase stays
// 'playing', so the focused button stays pressable; and start() creates the
// engine *before* assigning engine.current, so a second start() that enters
// during `await e.init()` passes the same `if (!engine.current)` guard. Two
// engines are built, the first to finish its init wins engine.current, and the
// other one is never destroyed — the unmount cleanup only sees engine.current.
// Its native VideoPlayer, decoder and claimed media session live on.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {StreamSource} from '../src/gen/media';

jest.mock('../src/core/api', () => {
  const stub: Record<string, (...a: never[]) => Promise<unknown>> = {
    resolveStream: async () => ({
      resolvedUrl: 'https://example.test/live.m3u8',
      httpHeaders: {},
      isLive: true,
      extra: {},
    }),
  };
  return {mycelium: new Proxy(stub, {get: (t, k) => (typeof k === 'string' && k in t ? t[k] : async () => ({}))})};
});

interface FakeEngine {
  destroyCalls: number;
  fire(type: string): void;
}
const engines: FakeEngine[] = [];
// Held open until the test lets them settle: these are the windows a second
// press lands in (a Fire TV destroy() and init() both take seconds).
const destroyGates: Array<() => void> = [];
const initGates: Array<() => void> = [];
// Hold the next engine's init() only: the one a slow destroy() left unassigned.
let mockHoldInit = 0;
jest.mock('../src/player/engine', () => ({
  PlayerEngine: class {
    destroyCalls = 0;
    private handlers = new Map<string, Array<(arg?: unknown) => void>>();
    position = 0;
    duration = 0;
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
    async init() {
      if (mockHoldInit-- > 0) {
        await new Promise<void>(done => initGates.push(done));
      }
    }
    async attachMediaControls() {}
    async open() {}
    async destroy() {
      this.destroyCalls++;
      await new Promise<void>(done => destroyGates.push(done));
    }
    on(type: string, cb: (arg?: unknown) => void) {
      const list = this.handlers.get(type) ?? [];
      list.push(cb);
      this.handlers.set(type, list);
      return () => {};
    }
    clearSurface() {}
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

const tvHandlers: Array<(e: {eventType: string; eventKeyAction?: number}) => void> = [];
const dims = {width: 1920, height: 1080, scale: 1, fontScale: 1};
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: (h: (e: {eventType: string; eventKeyAction?: number}) => void) => {
      tvHandlers.push(h);
    },
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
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
import type {PlayRequest} from '../src/player/session';

const sources: StreamSource[] = [{id: 'src-live', label: 'Canale', quality: '', isLive: true, path: []}];

const request: PlayRequest = {
  pluginId: 'p',
  streamId: 'src-live',
  sourceLabel: 'Canale',
  parentId: '',
  title: 'Un live',
  showTitle: '',
  poster: '',
  plot: '',
  genres: [],
  rating: 0,
  year: 2026,
  seasonNumber: 0,
  episodeNumber: 0,
  startAt: 0,
  isLive: true,
  sources,
};

/** Let start() and the promise chains run to the end. */
async function flush() {
  for (let i = 0; i < 30; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('«Riavvia» pressed twice', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;
  beforeEach(() => {
    jest.useFakeTimers();
    engines.length = 0;
    destroyGates.length = 0;
    initGates.length = 0;
    tvHandlers.length = 0;
    mockHoldInit = 0;
  });
  afterEach(() => {
    // Release anything still gated so the unmount cleanup can finish.
    destroyGates.splice(0).forEach(done => done());
    initGates.splice(0).forEach(done => done());
    act(() => r?.unmount());
    r = null;
    jest.useRealTimers();
  });

  /** A live playing, overlay up, with «Riavvia» on it. */
  async function playingLive() {
    act(() => {
      r = TestRenderer.create(<PlayerScreen request={request} onExit={() => {}} />);
    });
    await flush();
    act(() => engines[0].fire('playing'));
    await flush();
    act(() => tvHandlers[tvHandlers.length - 1]({eventType: 'up', eventKeyAction: 0}));
    await flush();
  }

  function pressRestart() {
    const b = r?.root.findAll(n => n.props.accessibilityLabel === 'Riavvia')[0];
    expect(b).toBeTruthy();
    act(() => {
      b?.props.onPress();
    });
  }

  function release(list: Array<() => void>) {
    list.splice(0).forEach(done => done());
  }

  it('destroys every engine it created', async () => {
    await playingLive();
    expect(engines).toHaveLength(1);

    // The first press: the running engine's destroy() is in flight, so
    // engine.current is null and the button is still pressable.
    pressRestart();
    expect(destroyGates).toHaveLength(1);

    // Its start() begins and is now inside the slow init(): the engine exists
    // but engine.current is still null.
    mockHoldInit = 1;
    release(destroyGates);
    await flush();
    expect(engines).toHaveLength(2);

    // The second press, in that window: another engine is built.
    pressRestart();
    await flush();
    expect(engines).toHaveLength(3);

    // Both inits land (the second engine's first), then the screen goes away.
    release(initGates);
    await flush();
    act(() => r?.unmount());
    r = null;
    release(initGates);
    release(destroyGates);
    await flush();

    expect(engines.filter(e => e.destroyCalls === 0)).toHaveLength(0);
  });
});