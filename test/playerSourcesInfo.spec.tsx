// Versions of a title, the info panel and the prompts, on the real player screen.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// Read lazily inside the mock factories: they run while the imports below are
// still being evaluated.
const live: Array<(e: {eventType: string; eventKeyAction: number}) => void> = [];

const mockResolved: string[] = [];
/** Holds the next resolve: the loading screen. */
let mockGate: Promise<void> | null = null;
const mockSkips = JSON.stringify([
  {skipType: 'op', interval: {startTime: 60, endTime: 150}},
  {skipType: 'ed', interval: {startTime: 1300, endTime: 1390}},
]);

jest.mock('../src/core/api', () => {
  const stub: Record<string, (...a: never[]) => Promise<unknown>> = {
    getStreams: async (_pluginId: string, mediaId: string) => [
      {id: 'src-' + mediaId, label: 'Italiano', quality: '', isLive: false, path: []},
      {id: 'jp-' + mediaId, label: 'Giapponese', quality: '', isLive: false, path: []},
    ],
    getDetails: async () => ({series: {seasons: [{number: 1, directoryId: 's1'}]}}),
    browse: async () => ({
      items: [],
      hasMore: false,
      episodes: [1, 2, 3].map(n => ({
        id: `ep-${n}`,
        title: `Episodio ${n}`,
        thumbnailUrl: '',
        episodeNumber: n,
        seasonNumber: 1,
        extra: {filler: n === 2 ? 'filler' : ''},
      })),
    }),
    resolveStream: async (a: {streamId: string}) => {
      mockResolved.push(a.streamId);
      await mockGate;
      return {
        resolvedUrl: 'https://example.test/v.m3u8',
        httpHeaders: {},
        isLive: false,
        extra: {skip_times: mockSkips},
      };
    },
  };
  return {mycelium: new Proxy(stub, {get: (t, k) => (typeof k === 'string' && k in t ? t[k] : async () => ({}))})};
});

interface FakeEngine {
  position: number;
  duration: number;
  paused: boolean;
  seeks: number[];
  plays: number;
  fire(type: string): void;
}
const engines: FakeEngine[] = [];
jest.mock('../src/player/engine', () => ({
  PlayerEngine: class {
    private handlers = new Map<string, Array<(arg?: unknown) => void>>();
    position = 0;
    duration = 1440;
    seeks: number[] = [];
    plays = 0;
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
    play() {
      this.plays++;
      this.paused = false;
      this.fire('playing');
    }
    pause() {
      this.paused = true;
      this.fire('pause');
    }
    seek(t: number) {
      this.seeks.push(t);
      this.position = t;
    }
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

const mockBack = {
  addEventListener: () => ({remove: () => {}}),
};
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
        live.push(cb);
        return () => {
          const i = live.indexOf(cb);
          if (i >= 0) {
            live.splice(i, 1);
          }
        };
      }, [cb]);
    },
    useKeplerBackHandler: () => mockBack,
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

const mockAuth = {profile: {preferencesJson: ''}, session: {deviceId: 'tv-1'}};
jest.mock('../src/state/auth', () => ({useAuth: () => mockAuth}));
jest.mock('../src/core/remote', () => ({
  attachRemotePlayer: () => undefined,
  detachRemotePlayer: () => undefined,
  remoteAccessAsking: () => false,
  remoteChanged: () => undefined,
}));

import {PlayerScreen} from '../src/player/PlayerScreen';
import {PlayRequest, requestFromCw} from '../src/player/session';
import type {ContinueWatchingItem} from '../src/gen/media';

async function flush() {
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('PlayerScreen: lingue, informazioni e pulsanti sopra la barra', () => {
  let r: TestRenderer.ReactTestRenderer;
  const e = () => engines[0];

  async function playing(req: PlayRequest) {
    act(() => {
      r = TestRenderer.create(<PlayerScreen request={req} onExit={() => {}} />);
    });
    await flush();
    act(() => e().fire('playing'));
    await flush();
  }
  const cw = () =>
    requestFromCw({
      pluginId: 'p',
      mediaId: 'src-ep-2',
      parentId: 'series',
      navigationContext: 'Serie',
      title: 'Episodio 2',
      progressTime: 600,
      seasonNumber: 1,
      episodeNumber: 2,
      poster: '',
      plot: '',
      genres: [],
      rating: 0,
      year: 0,
    } as unknown as ContinueWatchingItem);
  const press = async (match: (p: Record<string, unknown>) => boolean) => {
    const n = r.root.findAll(x => !!x.props.onPress && match(x.props))[0];
    expect(!!n).toBe(true);
    act(() => n.props.onPress());
    await flush();
  };
  const rows = () => r.root.findAll(n => 'first' in n.props).map(n => n.props.label as string);
  const openAudio = async () => {
    await press(p => p.icon === 'settings');
    await press(p => p.label === 'Audio');
  };

  beforeEach(() => {
    mockResolved.length = 0;
    engines.length = 0;
    live.length = 0;
    mockGate = null;
  });
  afterEach(() => act(() => r.unmount()));

  it('da «Continua a guardare» si può cambiare lingua', async () => {
    await playing(cw());
    await openAudio();
    expect(rows()).toEqual(['Italiano', 'Giapponese']);
    expect(r.root.findAll(n => 'first' in n.props && !!n.props.active).map(n => n.props.label)).toEqual(['Italiano']);
  });

  it('cambiando lingua la vecchia tace subito, e la nuova riprende da lì', async () => {
    await playing(cw());
    e().position = 700;
    act(() => e().fire('timeupdate'));
    await openAudio();
    let open!: () => void;
    mockGate = new Promise(ok => (open = ok));
    await press(p => p.label === 'Giapponese');
    // Still resolving: the old stream is silent.
    expect(mockResolved).toEqual(['src-ep-2', 'jp-ep-2']);
    expect(e().paused).toBe(true);
    await act(async () => open());
    await flush();
    act(() => e().fire('playing'));
    expect(e().position).toBe(700);
  });

  // The row of an old client can hold an id its plugin only extends
  // ("…::ita" → "…::ita::ita"): offered and saved, it never plays again.
  it('versioni che non contengono quella in corso non si offrono', async () => {
    await playing({...cw(), parentId: '', seasonNumber: 0, episodeNumber: 0});
    await press(p => p.icon === 'settings');
    expect(r.root.findAll(n => n.props.label === 'Audio' && !!n.props.onPress)).toHaveLength(0);
  });

  it('↑ dalla barra porta a «Salta sigla» solo quando c’è', async () => {
    await playing(cw());
    const free = () =>
      r.root
        // The controls' guide, not the whole screen's.
        .findAll(n => n.props.trapFocusDown === true && 'trapFocusUp' in n.props && !n.props.nativeID)
        .map(n => n.props.trapFocusUp);
    expect(free()).toContain(true);
    e().position = 70;
    act(() => e().fire('timeupdate'));
    expect(free()).toContain(false);
    expect(free()).not.toContain(true);
  });

  it('le informazioni dicono se è un filler', async () => {
    await playing(cw());
    await press(p => p.icon === 'info');
    const texts = r.root.findAll(n => (n.type as unknown) === 'Text').map(n => [n.props.children].flat().join(''));
    expect(texts).toContain('Filler');
  });
});
