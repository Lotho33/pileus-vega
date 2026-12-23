// Regression: a Back (unmount) while the engine is still inside init() left
// that engine alive for the whole session — the cleanup ran while
// engine.current was still null, so nothing was destroyed, and start() went on
// to open() and play() it on an unmounted screen.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockApiCalls: string[] = [];
// Every call answers with an empty message; the calls themselves are recorded.
jest.mock('../src/core/api', () => ({
  mycelium: new Proxy({}, {
    get: (_t, k) => () => {
      mockApiCalls.push(String(k));
      return Promise.resolve({});
    },
  }),
}));

const mockAuth = {profile: null, session: {deviceId: 'tv-1'}};
jest.mock('../src/state/auth', () => ({useAuth: () => mockAuth}));

const mockBacks: Array<() => boolean> = [];
const mockAppState = {getComponentInstance: () => ({id: 'component-1'})};
// react-native is this module under jest (moduleNameMapper): keep it whole,
// only the TV hooks change.
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({
      addEventListener: (_: string, fn: () => boolean) => {
        mockBacks.push(fn);
        return {remove: () => mockBacks.splice(mockBacks.indexOf(fn), 1)};
      },
    }),
    useKeplerAppStateManager: () => mockAppState,
    // The preset's Dimensions has no working subscription: unmount throws.
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

// The native video surface and captions: nothing to render under jest.
jest.mock('@amazon-devices/react-native-w3cmedia', () => ({
  KeplerVideoSurfaceView: () => null,
  KeplerCaptionsView: () => null,
}));

interface MockEngineShape {
  initCalls: number;
  destroyCalls: number;
  openCalls: string[];
  playCalls: number;
  mediaControls: number;
  /** Resolved by the test: init() stays pending until then. */
  initDone: () => void;
}

const mockEngines: MockEngineShape[] = [];
// The class lives in the factory (a jest.mock factory may not read out-of-scope
// values); it only touches mockEngines from the constructor, i.e. lazily.
jest.mock('../src/player/engine', () => {
  class Engine {
    position = 0;
    duration = 0;
    paused = true;
    lastError = '';
    initCalls = 0;
    destroyCalls = 0;
    openCalls: string[] = [];
    playCalls = 0;
    mediaControls = 0;
    initDone = () => {};
    cues = {textAt: () => ''};
    videoSize = {w: 0, h: 0};

    async init(): Promise<void> {
      this.initCalls += 1;
      await new Promise<void>(resolve => {
        this.initDone = resolve;
      });
    }

    async attachMediaControls(): Promise<void> {
      this.mediaControls += 1;
    }

    async open(url: string): Promise<void> {
      this.openCalls.push(url);
    }

    play(): void {
      this.playCalls += 1;
    }

    pause(): void {
      this.paused = true;
    }

    async destroy(): Promise<void> {
      this.destroyCalls += 1;
    }

    setRate(): void {}
    setMuted(): void {}
    setSurface(): void {}
    setCaptions(): void {}
    on(): void {}
    audioTracks() {
      return [];
    }
    textTracks() {
      return [];
    }
    videoTracks() {
      return [];
    }
  }
  return {
    PlayerEngine: class extends Engine {
      constructor() {
        super();
        mockEngines.push(this as unknown as MockEngineShape);
      }
    },
  };
});

import {PlayerScreen} from '../src/player/PlayerScreen';
import {emptyRequest} from '../src/player/session';

const DIRECT_URL = 'https://proxy.example/file.mp4';

function mount() {
  const onExit = jest.fn();
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(
      <PlayerScreen request={emptyRequest({streamId: 'm-1', title: 'Film', directUrl: DIRECT_URL})} onExit={onExit} />,
    );
  });
  return {r, onExit};
}

describe('a Back during init()', () => {
  beforeEach(() => {
    mockEngines.length = 0;
    mockApiCalls.length = 0;
    mockBacks.length = 0;
  });

  it('destroys the engine instead of leaving it opened and playing', async () => {
    const {r} = mount();
    expect(mockEngines).toHaveLength(1);
    const e = mockEngines[0];
    expect(e.initCalls).toBe(1);
    // Back before the first frame: the screen goes away while init() is pending.
    act(() => r.unmount());
    await act(async () => {
      e.initDone();
    });
    await act(async () => {});

    expect(e.destroyCalls).toBe(1);
    expect(e.mediaControls).toBe(0);
    expect(e.openCalls).toEqual([]);
    expect(e.playCalls).toBe(0);
  });

  it('control: a Back once the engine is assigned destroys it', async () => {
    const {r} = mount();
    const e = mockEngines[0];
    await act(async () => {
      e.initDone();
    });
    await act(async () => {});
    expect(e.openCalls).toEqual([DIRECT_URL]);
    act(() => r.unmount());
    await act(async () => {});
    expect(e.destroyCalls).toBe(1);
    expect(e.playCalls).toBe(1);
  });
});