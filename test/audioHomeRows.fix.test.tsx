// Le due righe nuove della home di musica e podcast: «Fatti per te» (un
// elemento per artista ascoltato di recente, OK ascolta i suoi brani) e
// «Nuove puntate» (le puntate più recenti dei podcast ascoltati o salvati:
// al massimo tre richieste insieme, solo con la home visibile, mezz'ora in
// cache, un podcast in errore non toglie la riga). La rete è finta.
import React from 'react';
import TestRenderer, {act, type ReactTestRenderer} from 'react-test-renderer';
import type {BrowseResponse, CatalogDef, PluginInfo} from '../src/gen/media';

const mockCat = jest.fn();
const mockBrowse = jest.fn();
const mockStreams = jest.fn();
const mockUpdate = jest.fn();
const mockRows: Record<string, Record<string, any>> = {};
let mockSaved: MyListItem[] = [];
let mockKey: (e: unknown) => void = () => {};
const mockKeys = new Set<{current: (e: unknown) => void}>();

jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {
    creds: {profileId: 'p1'},
    getCatalog: (...a: unknown[]) => mockCat(...a),
    browse: (...a: unknown[]) => mockBrowse(...a),
    getStreams: (...a: unknown[]) => mockStreams(...a),
    resolveStream: async () => ({resolvedUrl: 'x'}),
  },
}));
jest.mock('../src/core/myList', () => {
  const actual = jest.requireActual('../src/core/myList');
  return {...actual, useMyList: () => ({items: mockSaved, supported: true, failed: false})};
});
jest.mock('../src/core/cwOffline', () => ({updateProgress: (...a: unknown[]) => mockUpdate(...a)}));
jest.mock('../src/home/CarouselRow', () => ({
  __esModule: true,
  captionBlock: (fs: number) => fs * 2.6 + 16,
  CarouselRow: (p: Record<string, any>) => {
    mockRows[p.cards[0].key] = p;
    return null;
  },
}));
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  return new Proxy(actual, {
    get: (t, k) =>
      k === 'TVFocusGuideView'
        ? (p: object) => require('react').createElement(actual.View, p)
        : k === 'useTVEventHandler'
        ? (f: (e: unknown) => void) => {
            require('react').useEffect(() => {
              const h = {current: f};
              mockKeys.add(h);
              return () => mockKeys.delete(h);
            }, [f]);
          }
        : t[k as string],
  });
});

import {AudioHome} from '../src/audio/AudioHome';
import {PodcastNewStore} from '../src/audio/newPodcastEpisodes';
import {audioRequest} from '../src/audio/request';
import {recentSongs} from '../src/audio/recentSongs';
import {notePlugins} from '../src/core/covers';
import {setVideoCaps} from '../src/core/videoCapsHeader';
import {CatalogItem, ContinueWatchingItem, MyListItem} from '../src/gen/media';
import {computeLayout} from '../src/home/layout';

mockKey = e => act(() => [...mockKeys].forEach(h => h.current(e)));
const press = (k: string) => {
  mockKey({eventType: k, eventKeyAction: 0});
  mockKey({eventType: k, eventKeyAction: 1});
};
const L = computeLayout(1920, 1080);
/** Un plugin per test: la storia e la cache delle puntate sono per plugin. */
const MUSIC = ['mu1', 'mu2', 'mu3'];
const PODS = ['pd1', 'pd2', 'pd3', 'pd4', 'pd5', 'pd6'];
const heard = (id: string, artist: string) => ({id, title: `Brano ${id}`, artist, cover: `c${id}.jpg`});
const episode = (id: string, show: string, day: string) =>
  CatalogItem.fromPartial({
    id,
    title: `Puntata ${id}`,
    mediaType: 'podcast',
    showId: show,
    posterUrl: `c${id}.jpg`,
    extra: {air_date: day, show_title: `Show ${show}`},
  });
const heardIn = (show: string, episodeId: string) =>
  ContinueWatchingItem.fromPartial({pluginId: 'pod', parentId: show, mediaId: `${episodeId}:opus`, title: 'Puntata'});
const savedShow = (pluginId: string, show: string) =>
  MyListItem.fromPartial({pluginId, mediaId: show, title: `Show ${show}`, mediaType: 'podcast'});

const mounted: ReactTestRenderer[] = [];
type Over = Partial<React.ComponentProps<typeof AudioHome>>;
async function home(pluginId: string, over: Over = {}) {
  const props = {
    plugin: {pluginId, name: pluginId} as PluginInfo,
    catalogs: [] as CatalogDef[],
    cw: [],
    L,
    navOpen: false,
    inactive: false,
    refocus: {token: 0, restore: false},
    onOpenNav: jest.fn(),
    onOpenSearch: jest.fn(),
    ...over,
    onOpenItem: jest.fn(),
  };
  let r!: ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<AudioHome {...props} />);
  });
  mounted.push(r);
  await act(async () => {});
  return {r, props, again: (o: Over) => act(() => r.update(<AudioHome {...props} {...o} />))};
}

beforeEach(() => {
  jest.useFakeTimers();
  setVideoCaps({hdr: false, hevc: true, maxHeight: 1080, audio: ['opus', 'aac']});
  mockCat.mockReset().mockResolvedValue({items: [], hasMore: false});
  mockBrowse.mockReset().mockResolvedValue({items: [], hasMore: false});
  mockStreams
    .mockReset()
    .mockImplementation(async (_p: string, id: string) => [
      {id: `${id}:opus`, label: 'Opus · WebM'},
      {id: `${id}:aac`, label: 'AAC · m4a'},
    ]);
  mockUpdate.mockReset();
  mockSaved = [];
  mockKeys.clear();
  Object.keys(mockRows).forEach(k => delete mockRows[k]);
  notePlugins([
    ...MUSIC.map(p => ({pluginId: p, capabilities: ['music'], catalogs: []})),
    ...PODS.map(p => ({pluginId: p, capabilities: ['podcast'], catalogs: []})),
  ]);
});
afterEach(() => {
  act(() => mounted.splice(0).forEach(r => r.unmount()));
  jest.useRealTimers();
  setVideoCaps(undefined);
});

test('«Fatti per te»: un elemento per artista, dal più recente; OK ascolta i suoi brani', async () => {
  const id = 'mu1';
  await recentSongs.add(id, heard('s1', 'A'));
  await recentSongs.add(id, heard('s2', 'B'));
  await recentSongs.add(id, heard('s3', 'A'));
  await recentSongs.add(id, heard('s4', 'C'));
  const {r, props} = await home(id);
  expect(JSON.stringify(r.toJSON())).toContain('Fatti per te');
  const row = mockRows[`${id}:artist:C`];
  expect(row.cards.map((c: {title: string}) => c.title)).toEqual(['C', 'A', 'B']);
  act(() => row.onPressCard(1));
  const [card, among] = props.onOpenItem.mock.calls[0];
  expect([card.title, card.key, card.open.mediaId, card.open.isDir]).toEqual(['A', `${id}:artist:A`, 's3', false]);
  expect(among.map((i: CatalogItem) => i.id)).toEqual(['s3', 's1']);
  // OK fa partire il brano, con la coda dello stesso artista
  const played = await audioRequest(id, card.open.item!, among);
  expect([played.streamId, played.song, played.artist, played.nav?.index, played.nav?.episodes.map(e => e.id)]).toEqual(
    ['s3:opus', true, 'A', 0, ['s3', 's1']],
  );
});

test('«Fatti per te»: al massimo dieci artisti; senza storia la riga non compare', async () => {
  const id = 'mu2';
  for (let n = 1; n <= 12; n++) {
    await recentSongs.add(id, heard(`s${n}`, `Artista ${n}`));
  }
  await home(id);
  const cards = mockRows[`${id}:artist:Artista 12`].cards.map((c: {title: string}) => c.title);
  expect(cards).toHaveLength(10);
  expect(cards).toEqual([
    'Artista 12',
    'Artista 11',
    'Artista 10',
    'Artista 9',
    'Artista 8',
    'Artista 7',
    'Artista 6',
    'Artista 5',
    'Artista 4',
    'Artista 3',
  ]);
  const senzaStoria = await home('mu3');
  expect(JSON.stringify(senzaStoria.r.toJSON())).not.toContain('Fatti per te');
});

test('«Nuove puntate»: dei podcast ascoltati e salvati, dalla più nuova; OK la fa partire', async () => {
  const id = 'pd1';
  mockBrowse.mockImplementation(async (_p: string, show: string) => ({
    items: {
      f1: [episode('e11', 'f1', '2024-05-01'), episode('e12', 'f1', '2024-06-01')],
      f2: [episode('e21', 'f2', '2024-05-15')],
      f3: [episode('e31', 'f3', '2024-04-01')],
    }[show],
    hasMore: false,
  }));
  mockSaved = [savedShow(id, 'f3')];
  const {r, props} = await home(id, {cw: [heardIn('f1', 'e11'), heardIn('f2', 'e21')]});
  expect(JSON.stringify(r.toJSON())).toContain('Nuove puntate');
  expect(mockBrowse.mock.calls.map(c => c[1]).sort()).toEqual(['f1', 'f2', 'f3']);
  expect(mockRows[`${id}:e12`].cards.map((c: {title: string}) => c.title)).toEqual([
    'Puntata e12',
    'Puntata e21',
    'Puntata e11',
    'Puntata e31',
  ]);
  act(() => mockRows[`${id}:e12`].onPressCard(0));
  const [card, among] = props.onOpenItem.mock.calls[0];
  expect([card.open.mediaId, card.open.isDir, among.map((i: CatalogItem) => i.id)]).toEqual([
    'e12',
    false,
    ['e12', 'e21', 'e11', 'e31'],
  ]);
  // parte subito, come le altre puntate: una sorgente, nessun formato da scegliere
  const played = await audioRequest(id, card.open.item!, among);
  expect([played.streamId, played.song, played.nav, played.parentId, played.showTitle]).toEqual([
    'e12:opus',
    undefined,
    undefined,
    'f1',
    'Show f1',
  ]);
});

test('«Nuove puntate»: al massimo venti, con tre richieste insieme', async () => {
  const id = 'pd2';
  const go: (() => void)[] = [];
  let live = 0;
  let peak = 0;
  mockBrowse.mockImplementation(() => {
    live++;
    peak = Math.max(peak, live);
    return new Promise(res =>
      go.push(() => {
        live--;
        res({items: [episode(`e${go.length}`, 'f1', '2024-06-01')], hasMore: false});
      }),
    );
  });
  await home(id, {cw: ['f1', 'f2', 'f3', 'f4', 'f5', 'f6'].map((s, n) => heardIn(s, `x${n}`))});
  expect(mockBrowse).toHaveBeenCalledTimes(3);
  while (go.length) {
    await act(async () => go.shift()!());
  }
  // sei show, mai più di tre insieme
  expect(peak).toBe(3);
  expect(mockBrowse).toHaveBeenCalledTimes(6);
  // venti al massimo: una show sola con venticinque puntate riempie la riga
  mockBrowse.mockResolvedValue({
    items: Array.from({length: 25}, (_, n) => episode(`m${n}`, 'f1', `2024-06-${String(30 - n).padStart(2, '0')}`)),
    hasMore: false,
  });
  await home('pd3', {cw: [heardIn('f1', 'e1')]});
  expect(mockRows['pd3:m0'].cards).toHaveLength(20);
  expect(mockRows['pd3:m0'].cards.map((c: {title: string}) => c.title)[0]).toBe('Puntata m0');
});

test('«Nuove puntate»: un podcast in errore non toglie la riga, e non resta in cache', async () => {
  const id = 'pd4';
  mockBrowse.mockImplementation(async (_p: string, show: string) => {
    if (show === 'bad') {
      throw new Error('giù');
    }
    return {items: [episode('e21', 'f2', '2024-05-15')], hasMore: false};
  });
  const cw = [heardIn('bad', 'e9'), heardIn('f2', 'e21')];
  const {r} = await home(id, {cw});
  expect(JSON.stringify(r.toJSON())).toContain('Nuove puntate');
  expect(mockRows[`${id}:e21`].cards).toHaveLength(1);
  // ci si torna: si richiama solo quello che aveva fallito
  mockBrowse
    .mockClear()
    .mockImplementation(async () => ({
      items: [episode('e9', 'bad', '2024-06-15')],
      hasMore: false,
    }));
  await home(id, {cw});
  expect(mockBrowse.mock.calls.map(c => c[1])).toEqual(['bad']);
});

test("«Nuove puntate»: si chiede solo con la home visibile, e una volta per podcast", async () => {
  const id = 'pd5';
  mockBrowse.mockImplementation(async (_p: string, show: string) => ({
    items: [episode(`e${show}`, show, '2024-06-01')],
    hasMore: false,
  }));
  const cw = ['f1', 'f2'].map(s => heardIn(s, `x${s}`));
  const {again} = await home(id, {cw, inactive: true});
  expect(mockBrowse).not.toHaveBeenCalled();
  again({inactive: false});
  await act(async () => {});
  expect(mockBrowse.mock.calls.map(c => c[1]).sort()).toEqual(['f1', 'f2']);
  again({inactive: true});
  again({inactive: false});
  await act(async () => {});
  expect(mockBrowse).toHaveBeenCalledTimes(2);
});

test("la risposta resta in cache mezz'ora, poi si chiede di nuovo", async () => {
  let t = 0;
  const browse = jest.fn(
    async (_p: string, show: string): Promise<BrowseResponse> => ({
      items: [episode(`e${show}`, show, '2024-06-01')],
      hasMore: false,
      episodes: [],
    }),
  );
  const store = new PodcastNewStore(browse, () => 'p', () => t);
  expect((await store.row('pd7', ['f1'])).map(i => i.id)).toEqual(['ef1']);
  expect(browse).toHaveBeenCalledTimes(1);
  await store.row('pd7', ['f1']);
  expect(browse).toHaveBeenCalledTimes(1);
  t += 30 * 60 * 1000 - 1;
  await store.row('pd7', ['f1']);
  expect(browse).toHaveBeenCalledTimes(1);
  t += 2;
  await store.row('pd7', ['f1']);
  expect(browse).toHaveBeenCalledTimes(2);
});

test('il fuoco non salta quando «Nuove puntate» arriva dopo', async () => {
  const id = 'pd6';
  const go: (() => void)[] = [];
  mockBrowse.mockImplementation(
    () => new Promise(res => go.push(() => res({items: [episode('e1', 'f1', '2024-06-01')], hasMore: false}))),
  );
  const {r, again} = await home(id, {cw: [heardIn('f1', 'x1')], inactive: true});
  expect(mockBrowse).not.toHaveBeenCalled();
  again({inactive: false, refocus: {token: 1, restore: false}});
  await act(async () => {});
  // il focus gate si alza per SETTLE_MS dopo che la home torna visibile
  await act(async () => jest.advanceTimersByTime(400));
  act(() => mockRows['cw:pod:x1:opus'].onFocusCard(0));
  expect(mockRows['cw:pod:x1:opus'].focusRequest).toMatchObject({index: 0, token: 1});
  await act(async () => go[0]());
  expect(JSON.stringify(r.toJSON())).toContain('Nuove puntate');
  // la riga che arriva non prende il fuoco: resta dove il telecomando l'aveva messo
  expect(mockRows[`${id}:e1`].takeFocus).toBe(false);
  expect(mockRows[`${id}:e1`].focusRequest).toBeNull();
  expect(mockRows['cw:pod:x1:opus'].focusRequest).toMatchObject({index: 0, token: 1});
  // ↓ ci arriva, quando lo chiede chi usa il telecomando
  press('down');
  expect(mockRows[`${id}:e1`].focusRequest).toMatchObject({index: 0});
});