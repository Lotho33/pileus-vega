// Il lettore quando la rete cade: tre cose che l'utente nota.
//
// 1. L'errore con il pannello impostazioni aperto: il dialogo «Impossibile
//    riprodurre» usciva sopra un pannello rimasto montato, con le sue righe
//    focusabili e la sua focus guide che tiene il D-pad sotto il dialogo.
// 2. L'errore mentre il video è in pausa: il watchdog dei blocchi conta il
//    tempo in pausa come progresso, così la sua verifica «non c'è stato
//    progresso dall'errore» falliva sempre e non usciva nessun «Riprova».
// 3. «Riprova» dopo un cambio di episodio fallito: l'engine è ancora quello
//    dell'episodio uscito, e la sua posizione (1800 s) partiva l'episodio
//    nuovo a metà invece che dal suo punto di ripresa.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {PlayRequest} from '../src/player/session';
import type {StreamSource} from '../src/gen/media';

const resolveCalls: Array<{streamId: string; startPositionSec: number}> = [];
let mockResolveFails: (q: {streamId: string}) => boolean = () => false;
jest.mock('../src/core/api', () => {
  const stub: Record<string, (...a: never[]) => Promise<unknown>> = {
    resolveStream: async (q: unknown) => {
      const r = q as {streamId: string; startPositionSec: number};
      resolveCalls.push(r);
      if (mockResolveFails(r)) {
        throw new Error('il nodo non risponde');
      }
      return {resolvedUrl: 'https://example.test/film.m3u8', httpHeaders: {}, isLive: false, extra: {}};
    },
  };
  return {mycelium: new Proxy(stub, {get: (t, k) => (typeof k === 'string' && k in t ? t[k] : async () => ({}))})};
});

interface FakeEngine {
  fire(type: string): void;
  openArgs: Array<[string, unknown]>;
  position: number;
  paused: boolean;
  lastError: string;
}
const engines: FakeEngine[] = [];
jest.mock('../src/player/engine', () => ({
  PlayerEngine: class {
    openArgs: Array<[string, unknown]> = [];
    private handlers = new Map<string, Array<(arg?: unknown) => void>>();
    position = 0;
    duration = 3600;
    paused = false;
    lastError = '';
    cues = {textAt: () => ''};
    constructor() {
      engines.push(this as unknown as FakeEngine);
    }
    fire(type: string) {
      this.handlers.get(type)?.forEach(cb => cb());
    }
    async init() {}
    async attachMediaControls() {}
    async open(url: string, opts: unknown) {
      this.openArgs.push([url, opts]);
    }
    async destroy() {}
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
    play() {
      this.paused = false;
    }
    pause() {
      this.paused = true;
    }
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
    useTVEventHandler: () => undefined,
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
    useKeplerAppStateManager: () => ({getComponentInstance: () => null}),
    useWindowDimensions: () => dims,
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});
// Animations off (as under Hardware modesto): a Presence then unmounts what it
// had right away, so a panel that should be gone is gone in the tree and not
// only in the fade — which the native driver never finishes here.
jest.mock('../src/core/motion', () => ({...jest.requireActual('../src/core/motion'), motionOn: () => false}));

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

const source: StreamSource = {id: 'src-1', label: 'Ita', quality: '', isLive: false, path: []};
const request: PlayRequest = {
  pluginId: 'p',
  streamId: 'src-1',
  sourceLabel: 'Ita',
  parentId: '',
  title: 'Un film',
  showTitle: '',
  poster: '',
  plot: '',
  genres: [],
  rating: 0,
  year: 2026,
  seasonNumber: 0,
  episodeNumber: 0,
  startAt: 600,
  isLive: false,
  sources: [source],
};

/** Drains the microtask queue: resolveWithRetry and the engine are all async. */
async function flush() {
  for (let i = 0; i < 30; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/** Advances the fake clock in steps, so timers that reschedule themselves run. */
async function run(ms: number, steps = 6) {
  for (let i = 0; i < steps; i++) {
    await act(async () => {
      jest.advanceTimersByTime(ms / steps);
      await Promise.resolve();
    });
    await flush();
  }
}

const labels = (r: TestRenderer.ReactTestRenderer | null) =>
  Array.from(
    new Set(
      r?.root
        .findAll(n => typeof n.props.accessibilityLabel === 'string')
        .map(n => n.props.accessibilityLabel as string),
    ),
  );

/** Every string on screen, panel titles and dialog titles included. */
const texts = (r: TestRenderer.ReactTestRenderer | null) =>
  (r?.root.findAll(n => String(n.type) === 'Text') ?? []).flatMap(n =>
    (Array.isArray(n.children) ? n.children : [n.children]).filter(c => typeof c === 'string'),
  );

describe('il lettore quando la rete cade', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;
  beforeEach(() => {
    jest.useFakeTimers();
    engines.length = 0;
    resolveCalls.length = 0;
    mockResolveFails = () => false;
  });
  afterEach(() => {
    act(() => r?.unmount());
    r = null;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  async function mount(req: PlayRequest = request) {
    act(() => {
      r = TestRenderer.create(<PlayerScreen request={req} onExit={() => {}} />);
    });
    await flush();
    act(() => engines[0].fire('playing'));
    await flush();
    act(() => {
      engines[0].position = 1800;
      engines[0].fire('timeupdate');
    });
    await flush();
  }

  function press(label: string) {
    const n = r?.root.findAll(x => x.props.accessibilityLabel === label)[0];
    act(() => {
      n?.props.onPress?.();
    });
  }

  it('l’errore con il pannello aperto lascia «Riprova» al D-pad', async () => {
    await mount();
    press('settings');
    await run(1000, 2);
    expect(texts(r)).toContain('Impostazioni');

    act(() => {
      engines[0].lastError = 'Errore di rete';
      engines[0].fire('error');
    });
    await run(7000);

    expect(texts(r)).toContain('Impossibile riprodurre');
    // The panel went with the playback: nothing of it is left under the dialog.
    expect(texts(r)).not.toContain('Impostazioni');
    expect(labels(r)).toContain('Riprova');
  });

  it('un errore mentre il video è in pausa mostra comunque «Riprova»', async () => {
    await mount();
    press('pause');
    await flush();
    expect(engines[0].paused).toBe(true);

    act(() => {
      engines[0].lastError = 'Errore di rete';
      engines[0].fire('error');
    });
    // Longer than the grace: a watchdog tick always lands inside it.
    await run(8000);

    expect(texts(r)).toContain('Impossibile riprodurre');
    expect(labels(r)).toContain('Riprova');
  });

  it('«Riprova» dopo un cambio di episodio fallito riprende dall’episodio nuovo', async () => {
    const eps = require('../src/player/episodes');
    const nav = {
      episodes: [
        {id: 'ep-1', title: 'Uno', thumb: '', episodeNumber: 1, seasonNumber: 1},
        {id: 'ep-2', title: 'Due', thumb: '', episodeNumber: 2, seasonNumber: 1},
      ],
      index: 0,
      seasonIds: [],
      seasonIndex: 0,
      seriesPoster: '',
    };
    jest.spyOn(eps, 'stepEpisode').mockResolvedValue({...nav, index: 1});
    jest.spyOn(eps, 'requestForEpisode').mockResolvedValue({
      ...request,
      parentId: 'serie',
      streamId: 'src-2',
      title: 'Due',
      seasonNumber: 1,
      episodeNumber: 2,
      startAt: 0,
      nav,
      sources: [{id: 'src-2', label: 'Ita', quality: '', isLive: false, path: []}],
    });
    mockResolveFails = q => q.streamId === 'src-2';
    await mount({...request, parentId: 'serie', nav});

    // The episode ends: the switch starts and its resolve never comes back.
    act(() => engines[0].fire('ended'));
    await run(25000, 8);

    expect(texts(r)).toContain('Impossibile riprodurre');
    press('Riprova');
    await flush();

    // The new episode, from its own resume point — not from 1800 s of the old one.
    const last = resolveCalls[resolveCalls.length - 1];
    expect(last).toEqual({pluginId: 'p', streamId: 'src-2', startPositionSec: 0, takeOver: false});
  });
});