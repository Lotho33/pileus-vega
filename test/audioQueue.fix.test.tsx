// La coda dei brani nel lettore (src/audio/playerQueue.ts collegata in
// PlayerScreen.tsx): il pulsante «Coda» con i brani e quello in corso a fuoco,
// «Casuale» che mischia i rimanenti, «Ripeti» a fine brano. Un podcast ha un
// episodio solo: da lui niente coda.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {StreamSource} from '../src/gen/media';

// Which song's sources the player asked the server for, and the urls opened.
const mockAsked: string[] = [];
const mockOpenCalls: string[] = [];
// Where the screen asks TV focus for (core/focus.ts, wrapped below).
const mockAims: Array<() => unknown> = [];
const mockControls: Array<{next: () => void; previous: () => void}> = [];
// The hardware Back handler, as useKeplerBackHandler() registers it.
const mockBack: Array<() => boolean> = [];

jest.mock('../src/core/api', () => {
  const stub: Record<string, (...a: never[]) => Promise<unknown>> = {
    getStreams: async (_pluginId: string, mediaId: string) => {
      mockAsked.push(mediaId);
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
  seeks: number[];
  plays: number;
}
const mockEngines: FakeEngine[] = [];
jest.mock('../src/player/engine', () => ({
  PlayerEngine: class {
    private handlers = new Map<string, Array<(arg?: unknown) => void>>();
    position = 120;
    duration = 1800;
    paused = false;
    lastError = '';
    // The subtitle loop reads cues every 200 ms.
    cues = {textAt: () => ''};
    seeks: number[] = [];
    plays = 0;
    constructor() {
      mockEngines.push(this as unknown as FakeEngine);
    }
    fire(type: string) {
      this.handlers.get(type)?.forEach(cb => cb());
    }
    async init() {}
    // The remote's media session keys, as attachMediaControls() wires them.
    async attachMediaControls(_instance: unknown, a: {next: () => void; previous: () => void}) {
      mockControls.push(a);
    }
    async open(url: string) {
      mockOpenCalls.push(url);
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
    play() {
      this.plays++;
    }
    pause() {
      this.paused = true;
    }
    seek(t: number) {
      this.seeks.push(t);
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

const mockTvHandlers: Array<(e: {eventType: string; eventKeyAction: number}) => void> = [];
const mockDims = {width: 1920, height: 1080, scale: 1, fontScale: 1};
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: (h: (e: {eventType: string; eventKeyAction: number}) => void) => {
      mockTvHandlers.push(h);
    },
    useKeplerBackHandler: () => ({
      addEventListener: (_type: string, h: () => boolean) => {
        mockBack.push(h);
        return {remove: () => {}};
      },
    }),
    useKeplerAppStateManager: () => ({getComponentInstance: () => null}),
    useWindowDimensions: () => mockDims,
  };
  // A Proxy, not a spread: the module's exports are lazy getters.
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

jest.mock('@amazon-devices/react-native-w3cmedia', () => ({
  KeplerVideoSurfaceView: (p: object) => require('react').createElement('VideoSurface', p),
  KeplerCaptionsView: () => null,
}));
jest.mock('@amazon-devices/react-native-svg', () => ({SvgXml: () => null}));
// No animations: a panel's Presence would keep the closed panel mounted while
// its fade-out runs, and its timer would fire after the teardown.
jest.mock('../src/core/motion', () => ({
  ...jest.requireActual('../src/core/motion'),
  motionOn: () => false,
}));

// focusSoon() calls the module-local requestFocus: wrapping the export records
// nothing. Wrap focusSoon and evaluate its getter to name the target.
jest.mock('../src/core/focus', () => {
  const actual = jest.requireActual('../src/core/focus');
  return {
    __esModule: true,
    ...actual,
    focusSoon: (get: () => unknown) => {
      mockAims.push(get);
      return actual.focusSoon(get);
    },
  };
});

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

const sources: StreamSource[] = [{id: 'src-s2', label: 'Server', quality: '', isLive: false, path: []}];
const song = (n: number) => ({
  id: `s${n}`,
  title: `Brano ${n}`,
  thumb: '',
  episodeNumber: n,
  seasonNumber: 0,
  artist: `Artista ${n}`,
});

/** A song of an album of four, the second one playing. */
function songRequest(index = 1): PlayRequest {
  return {
    pluginId: 'mus',
    streamId: `src-s${index + 1}`,
    sourceLabel: 'Server',
    parentId: 'album',
    title: `Brano ${index + 1}`,
    artist: `Artista ${index + 1}`,
    showTitle: '',
    poster: '',
    plot: '',
    genres: [],
    rating: 0,
    year: 2021,
    seasonNumber: 0,
    episodeNumber: 0,
    startAt: 0,
    isLive: false,
    listen: true,
    song: true,
    sources,
    nav: {episodes: [song(1), song(2), song(3), song(4)], index, seasonIds: [], seasonIndex: 0, seriesPoster: ''},
  };
}

/** A podcast episode: one episode, no queue. */
const podcastRequest: PlayRequest = {
  pluginId: 'pod',
  streamId: 'src-e1',
  sourceLabel: 'Server',
  parentId: 'show',
  title: 'Puntata 1',
  showTitle: 'Show',
  poster: '',
  plot: '',
  genres: [],
  rating: 0,
  year: 2021,
  seasonNumber: 0,
  episodeNumber: 0,
  startAt: 0,
  isLive: false,
  listen: true,
  sources,
};

/** Let start() and the song change's promise chain run to the end. */
async function flush() {
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('la coda dei brani nel lettore', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;
  const onExit = jest.fn();
  beforeEach(() => {
    jest.useFakeTimers();
    mockAsked.length = 0;
    mockOpenCalls.length = 0;
    mockAims.length = 0;
    mockControls.length = 0;
    mockBack.length = 0;
    mockEngines.length = 0;
    onExit.mockClear();
  });
  afterEach(() => {
    act(() => r?.unmount());
    r = null;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  /** The player mounted and playing, with the song under it. */
  async function playing(request: PlayRequest = songRequest()) {
    act(() => {
      r = TestRenderer.create(<PlayerScreen request={request} onExit={onExit} />);
    });
    await flush();
    act(() => mockEngines[0].fire('playing'));
    await flush();
  }

  /** A control by its label (ControlButton's own prop), pressed. */
  function press(label: string) {
    const node = (r?.root.findAll(n => n.props.label === label && !!n.props.onPress) ?? [])[0];
    expect(node).toBeTruthy();
    act(() => node.props.onPress());
  }

  /** How many controls carry that label. */
  function buttons(label: string): number {
    return (r?.root.findAll(n => n.props.label === label) ?? []).length;
  }

  /** The «Coda» panel's rows, in play order. */
  function rows(): Array<{label: string; active: boolean; first: boolean}> {
    return (r?.root.findAll(n => 'first' in n.props) ?? []).map(n => ({
      label: n.props.label as string,
      active: !!n.props.active,
      first: !!n.props.first,
    }));
  }

  /** What the screen last asked TV focus for. */
  function aimed(): string {
    const get = mockAims[mockAims.length - 1];
    return (get?.() as {props?: {accessibilityLabel?: string}})?.props?.accessibilityLabel ?? 'nothing';
  }

  test('un pulsante «Coda» fra i comandi, solo per la musica', async () => {
    await playing();
    expect(buttons('Coda')).toBe(1);
    expect(buttons('Casuale: no')).toBe(1);
    expect(buttons('Ripeti: no')).toBe(1);
  });

  test('la coda si apre con i brani in ordine e quello in corso a fuoco', async () => {
    await playing();
    press('Coda');
    await flush();
    expect(rows().map(x => x.label)).toEqual(['Brano 1', 'Brano 2', 'Brano 3', 'Brano 4']);
    // Il brano in corso è evidenziato, e ci sopra va il fuoco.
    expect(
      rows()
        .filter(x => x.active)
        .map(x => x.label),
    ).toEqual(['Brano 2']);
    expect(
      rows()
        .filter(x => x.first)
        .map(x => x.label),
    ).toEqual(['Brano 2']);
  });

  test('OK su un brano della coda lo fa partire', async () => {
    await playing();
    press('Coda');
    await flush();
    act(() => (r?.root.findAll(n => 'first' in n.props && n.props.label === 'Brano 3') ?? [])[0].props.onPress());
    await flush();
    // Il terzo brano è quello chiesto al server e messo in riproduzione.
    expect(mockAsked).toContain('s3');
    expect(mockOpenCalls).toContain('https://example.test/src-s3.m3u8');
    expect(rows()).toEqual([]);
  });

  test('OK sul brano in corso lo ricomincia da capo', async () => {
    await playing();
    press('Coda');
    await flush();
    const before = mockEngines[0].plays;
    act(() => (r?.root.findAll(n => 'first' in n.props && n.props.label === 'Brano 2') ?? [])[0].props.onPress());
    await flush();
    expect(mockEngines[0].seeks).toContain(0);
    expect(mockEngines[0].plays).toBe(before + 1);
    // Nessun altro brano chiesto al server.
    expect(mockAsked).toEqual([]);
  });

  test('Indietro chiude la coda e rimette il fuoco sul pulsante', async () => {
    await playing();
    press('Coda');
    await flush();
    act(() => {
      mockBack[mockBack.length - 1]();
    });
    await flush();
    expect(rows()).toEqual([]);
    expect(aimed()).toBe('Coda');
  });

  test('«Casuale» mischia i brani rimanenti, e il passo avanti segue', async () => {
    await playing();
    // Un mischio fissato: con rand 0 ogni scambio prende il primo.
    jest.spyOn(Math, 'random').mockReturnValue(0);
    press('Casuale: no');
    await flush();
    expect(buttons('Casuale: sì')).toBe(1);
    press('Coda');
    await flush();
    // I due già suonati e quello in corso stanno al loro posto.
    expect(rows().map(x => x.label)).toEqual(['Brano 1', 'Brano 2', 'Brano 4', 'Brano 3']);
    // Il brano dopo è il terzo dell'ordine mischiato.
    act(() => mockControls[0].next());
    await flush();
    expect(mockAsked).toEqual(['s4']);
    // Il brano nuovo è in riproduzione, e i comandi sono di nuovo a schermo.
    act(() => mockEngines[mockEngines.length - 1].fire('playing'));
    await flush();
    // Ripremuto «Casuale»: torna l'ordine di sempre.
    press('Casuale: sì');
    await flush();
    expect(buttons('Casuale: no')).toBe(1);
    press('Coda');
    await flush();
    expect(rows().map(x => x.label)).toEqual(['Brano 1', 'Brano 2', 'Brano 3', 'Brano 4']);
  });

  test('«Casuale» suona ogni brano una volta sola, senza saltarne', async () => {
    await playing(songRequest(0));
    jest.spyOn(Math, 'random').mockReturnValue(0);
    press('Casuale: no');
    await flush();
    press('Coda');
    await flush();
    const order = rows().map(x => x.label.replace('Brano ', 's'));
    act(() => {
      mockBack[mockBack.length - 1]();
    });
    await flush();
    for (let i = 0; i < 3; i++) {
      act(() => mockControls[0].next());
      await flush();
      act(() => mockEngines[mockEngines.length - 1].fire('playing'));
      await flush();
    }
    expect(['s1', ...mockAsked]).toEqual(order);
    expect(new Set(order).size).toBe(4);
  });

  test('«Ripeti: coda» con un brano solo lo ricomincia', async () => {
    const one = songRequest(0);
    one.nav!.episodes = one.nav!.episodes.slice(0, 1);
    await playing(one);
    press('Ripeti: no');
    await flush();
    act(() => mockEngines[0].fire('ended'));
    await flush();
    expect(mockEngines[0].seeks).toContain(0);
    expect(onExit).not.toHaveBeenCalled();
  });

  test('«Ripeti» gira no, coda, brano', async () => {
    await playing();
    expect(buttons('Ripeti: no')).toBe(1);
    press('Ripeti: no');
    await flush();
    expect(buttons('Ripeti: coda')).toBe(1);
    press('Ripeti: coda');
    await flush();
    expect(buttons('Ripeti: brano')).toBe(1);
    press('Ripeti: brano');
    await flush();
    expect(buttons('Ripeti: no')).toBe(1);
  });

  test('a fine brano con «Ripeti: brano» si ricomincia da capo', async () => {
    await playing();
    // Due volte il pulsante: no → coda → brano (un rendering fra una e l'altra).
    press('Ripeti: no');
    await flush();
    press('Ripeti: coda');
    await flush();
    expect(buttons('Ripeti: brano')).toBe(1);
    act(() => mockEngines[0].fire('ended'));
    await flush();
    expect(mockEngines[0].seeks).toContain(0);
    // Il brano è lo stesso: nessun altro aperto.
    expect(mockOpenCalls).toEqual(['https://example.test/src-s2.m3u8']);
    expect(onExit).not.toHaveBeenCalled();
  });

  test('a fine coda senza «Ripeti» si esce, come oggi', async () => {
    // L'ultimo brano della coda: non c'è niente dopo.
    await playing(songRequest(3));
    expect(mockAsked).toEqual([]);
    act(() => mockEngines[0].fire('ended'));
    await flush();
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(mockOpenCalls).toEqual(['https://example.test/src-s4.m3u8']);
  });

  test('con «Ripeti: coda» a fine si ricomincia dal primo', async () => {
    await playing(songRequest(3));
    press('Ripeti: no');
    await flush();
    act(() => mockEngines[0].fire('ended'));
    await flush();
    expect(mockAsked).toEqual(['s1']);
    expect(onExit).not.toHaveBeenCalled();
  });

  test('un podcast non ha coda', async () => {
    await playing(podcastRequest);
    expect(buttons('Coda')).toBe(0);
    expect(buttons('Casuale: no')).toBe(0);
    expect(buttons('Ripeti: no')).toBe(0);
    // E il passo avanti resta quello dell'episodio (qui: niente).
    act(() => mockControls[0].next());
    await flush();
    expect(mockAsked).toEqual([]);
  });
});
