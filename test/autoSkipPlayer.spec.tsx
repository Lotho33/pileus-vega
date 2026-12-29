// The automatic skip and the next-episode choice on the real player screen.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {StreamSource} from '../src/gen/media';

// Read lazily inside the mock factories: they run while the imports below are
// still being evaluated.
const live: Array<(e: {eventType: string; eventKeyAction: number}) => void> = [];

const mockResolved: string[] = [];
const mockSkips = JSON.stringify([
  {skipType: 'op', interval: {startTime: 60, endTime: 150}},
  {skipType: 'ed', interval: {startTime: 1300, endTime: 1390}},
]);

jest.mock('../src/core/api', () => {
  const stub: Record<string, (...a: never[]) => Promise<unknown>> = {
    getStreams: async (_pluginId: string, mediaId: string) => [
      {id: 'src-' + mediaId, label: 'Server', quality: '', isLive: false, path: []},
    ],
    resolveStream: async (a: {streamId: string}) => {
      mockResolved.push(a.streamId);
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

let backHandler: () => boolean = () => false;
const mockBack = {
  addEventListener: (_: string, cb: () => boolean) => {
    backHandler = cb;
    return {remove: () => {}};
  },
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

async function flush() {
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('PlayerScreen: salto della sigla e prossimo episodio', () => {
  let r: TestRenderer.ReactTestRenderer;
  let exits = 0;
  const e = () => engines[0];

  async function playing(autoplay: object, over: Partial<PlayRequest> = {}) {
    mockAuth.profile = {preferencesJson: JSON.stringify({v: 1, autoplay})};
    act(() => {
      r = TestRenderer.create(<PlayerScreen request={{...request, ...over}} onExit={() => exits++} />);
    });
    await flush();
    act(() => e().fire('playing'));
    await flush();
  }
  const at = (pos: number) => {
    e().position = pos;
    act(() => e().fire('timeupdate'));
  };
  const labels = () =>
    r.root.findAll(n => typeof n.props.accessibilityLabel === 'string').map(n => n.props.accessibilityLabel as string);
  const shows = (l: string) => labels().includes(l);
  /** The prompts leave with a fade. */
  const faded = () => act(() => new Promise<void>(ok => setTimeout(ok, 500)));
  const press = (l: string) =>
    act(() => r.root.findAll(n => n.props.accessibilityLabel === l && !!n.props.onPress)[0].props.onPress());
  const texts = () =>
    r.root
      .findAll(n => (n.type as unknown) === 'Text')
      .map(n => [n.props.children].flat().join(''))
      .join('|');

  beforeEach(() => {
    mockResolved.length = 0;
    engines.length = 0;
    live.length = 0;
    exits = 0;
  });
  afterEach(() => act(() => r.unmount()));

  it('mostra i secondi, poi salta', async () => {
    await playing({skipIntroSec: 5});
    at(60);
    expect(shows('Salta sigla (5 s)')).toBe(true);
    at(62.2);
    expect(shows('Salta sigla (3 s)')).toBe(true);
    expect(e().seeks).toEqual([]);
    at(65);
    expect(e().seeks).toEqual([150]);
  });

  it('«Subito» salta senza mostrare il pulsante', async () => {
    await playing({skipIntroSec: 0});
    at(60.2);
    expect(e().seeks).toEqual([150]);
    expect(labels().some(l => l.startsWith('Salta sigla'))).toBe(false);
  });

  it('di fabbrica resta il pulsante di sempre', async () => {
    await playing({});
    at(60);
    at(63);
    at(66);
    at(90);
    expect(shows('Salta sigla')).toBe(true);
    expect(e().seeks).toEqual([]);
  });

  it('Indietro ferma il conto, il pulsante resta e non si esce', async () => {
    await playing({skipIntroSec: 5});
    at(60);
    act(() => {
      backHandler();
    });
    expect(shows('Salta sigla')).toBe(true);
    at(63);
    at(66);
    at(69);
    expect(e().seeks).toEqual([]);
    expect(exits).toBe(0);
  });

  it('OK salta subito', async () => {
    await playing({skipIntroSec: 10});
    at(61);
    press('Salta sigla (10 s)');
    expect(e().seeks).toEqual([150]);
  });

  it('fermo in pausa e durante il caricamento', async () => {
    await playing({skipIntroSec: 3});
    at(60);
    act(() => e().fire('waiting'));
    at(64);
    expect(e().seeks).toEqual([]);
    act(() => e().fire('pause'));
    act(() => e().fire('playing'));
    expect(e().seeks).toEqual([150]);
  });

  it('una ripresa non parte dalla sigla: la posizione vale 0 finché non ci arriva', async () => {
    await playing({skipIntroSec: 0}, {startAt: 600});
    at(61);
    expect(e().seeks).toEqual([]);
    at(600);
    expect(e().seeks).toEqual([]);
  });

  it('mai per musica, podcast e live', async () => {
    await playing({skipIntroSec: 0}, {listen: true});
    at(61);
    expect(e().seeks).toEqual([]);
    act(() => r.unmount());
    engines.length = 0;
    await playing({skipIntroSec: 0}, {isLive: true});
    at(61);
    expect(e().seeks).toEqual([]);
  });

  it('i secondi scelti valgono per il prossimo episodio', async () => {
    await playing({nextEpisodeSec: 10});
    at(1300);
    expect(texts()).toContain('Prossimo episodio in 10s');
  });

  it('«Mai da solo»: il pulsante c’è, a fine file resta fermo e niente parte', async () => {
    await playing({nextEpisodeSec: -1});
    at(1301);
    expect(shows('Vai subito')).toBe(true);
    expect(texts()).not.toContain('Prossimo episodio in');
    at(1395);
    at(1439.9);
    act(() => e().fire('ended'));
    await flush();
    expect(e().paused).toBe(true);
    expect(shows('Vai subito')).toBe(true);
    expect(texts()).not.toContain('Episodio 3|Episodio 3');
    expect(exits).toBe(0);
    act(() => {
      backHandler();
    });
    expect(exits).toBe(1);
  });

  it('a file finito il riquadro chiuso torna, e play va avanti senza ripartire da capo', async () => {
    await playing({nextEpisodeSec: -1});
    at(1420);
    press('Chiudi');
    await faded();
    expect(shows('Vai subito')).toBe(false);
    at(1440);
    act(() => e().fire('ended'));
    await flush();
    expect(shows('Vai subito')).toBe(true);
    const plays = e().plays;
    act(() => [...live].forEach(cb => cb({eventType: 'playpause', eventKeyAction: 0})));
    expect(e().plays).toBe(plays);
    await flush();
    expect(mockResolved).toEqual(['src-ep-2', 'src-ep-3']);
  });
});
