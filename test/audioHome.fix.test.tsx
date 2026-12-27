// Musica e podcast su TV: un brano parte subito (prima chiedeva «Opus o AAC»
// sotto «Seleziona lingua»), con la sua coda; la home è a righe di copertine.
import React from 'react';
import TestRenderer, {act, type ReactTestRenderer} from 'react-test-renderer';
import type {CatalogDef, PluginInfo} from '../src/gen/media';

const mockCat = jest.fn();
const mockStreams = jest.fn();
const mockUpdate = jest.fn();
const mockRows: Record<string, Record<string, any>> = {};
let mockKey: (e: unknown) => void = () => {};
const mockKeys = new Set<{current: (e: unknown) => void}>();

jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {
    creds: {profileId: 'p1'},
    getCatalog: (...a: unknown[]) => mockCat(...a),
    getStreams: (...a: unknown[]) => mockStreams(...a),
    resolveStream: async () => ({resolvedUrl: 'x'}),
  },
}));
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
import {AudioFolder} from '../src/audio/AudioFolder';
import {recentSongs} from '../src/audio/recentSongs';
import {audioRequest, lengthOf} from '../src/audio/request';
import {notePlugins} from '../src/core/covers';
import {setVideoCaps} from '../src/core/videoCapsHeader';
import {CatalogItem, ContinueWatchingItem} from '../src/gen/media';
import {computeLayout} from '../src/home/layout';
import {requestForEpisode, stepEpisode} from '../src/player/episodes';
import {emptyRequest, isSong, markStarted, saveProgress} from '../src/player/session';

mockKey = e => act(() => [...mockKeys].forEach(h => h.current(e)));
const press = (k: string) => {
  mockKey({eventType: k, eventKeyAction: 0});
  mockKey({eventType: k, eventKeyAction: 1});
};
const L = computeLayout(1920, 1080);
const song = (id: string, artist = `Artista ${id}`) =>
  CatalogItem.fromPartial({id, title: `Brano ${id}`, mediaType: 'music', posterUrl: `c${id}.jpg`, extra: {artist, duration: '185'}});
const album = CatalogItem.fromPartial({id: 'alb', title: 'Album', mediaType: 'music', isDir: true, extra: {section: 'Album'}});
const opus = (id: string) => [
  {id: `${id}:opus`, label: 'Opus · WebM'},
  {id: `${id}:aac`, label: 'AAC · m4a'},
];

const mounted: ReactTestRenderer[] = [];
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  act(() => mounted.splice(0).forEach(r => r.unmount()));
  jest.useRealTimers();
});
beforeEach(() => {
  mockCat.mockReset();
  mockUpdate.mockReset();
  setVideoCaps({hdr: false, hevc: true, maxHeight: 1080, audio: ['opus', 'aac']});
  mockStreams.mockReset().mockImplementation(async (_p: string, id: string) => opus(id));
  mockKeys.clear();
  Object.keys(mockRows).forEach(k => delete mockRows[k]);
  notePlugins([{pluginId: 'yt', capabilities: ['music'], catalogs: []}, {pluginId: 'pod', capabilities: ['podcast'], catalogs: []}]);
});

test('a song starts on the server\'s first format, the songs around it queued', async () => {
  const r = await audioRequest('yt', song('2'), [song('1'), album, song('2'), song('3')]);
  expect(r.streamId).toBe('2:opus');
  expect([r.song, r.artist, r.nav?.index]).toEqual([true, 'Artista 2', 1]);
  expect(r.nav?.episodes.map(e => e.id)).toEqual(['1', '2', '3']);
  const next = await requestForEpisode(r, (await stepEpisode('yt', r.nav!, 2))!);
  expect([next.streamId, next.title, next.artist, next.poster, next.song]).toEqual([
    '3:opus', 'Brano 3', 'Artista 3', 'c3.jpg', true,
  ]);
  expect(await stepEpisode('yt', next.nav!, 3)).toBeNull();
});

test('a TV without Opus gets the other format, for the next songs too', async () => {
  setVideoCaps({hdr: false, hevc: true, maxHeight: 1080, audio: ['aac', 'mp3']});
  const r = await audioRequest('yt', song('1'), [song('1'), song('2')]);
  expect(r.streamId).toBe('1:aac');
  expect((await requestForEpisode(r, (await stepEpisode('yt', r.nav!, 1))!)).streamId).toBe('2:aac');
  setVideoCaps(undefined);
  expect((await audioRequest('yt', song('1'), [song('1')])).streamId).toBe('1:aac');
});

test('no source: said, not a silent nothing', async () => {
  mockStreams.mockResolvedValue([]);
  await expect(audioRequest('yt', song('1'))).rejects.toThrow('nessuna sorgente');
});

test('a podcast episode plays alone, from where it was left', async () => {
  const ep = CatalogItem.fromPartial({id: 'e1', title: 'Puntata', mediaType: 'podcast', showId: 'f1', extra: {show_title: 'Show'}});
  const cw = [ContinueWatchingItem.fromPartial({pluginId: 'pod', mediaId: 'e1:opus', progressTime: 700})];
  const r = await audioRequest('pod', ep, [ep, ep], cw);
  expect([r.startAt, r.parentId, r.showTitle, r.nav, isSong(r)]).toEqual([700, 'f1', 'Show', undefined, false]);
  await saveProgress(r, 720, 3000);
  expect(mockUpdate).toHaveBeenCalledTimes(1);
});

test('songs leave nothing in Continue Watching, started from a phone too', async () => {
  const r = await audioRequest('yt', song('1'));
  await markStarted(r, 200);
  await saveProgress(r, 100, 200);
  await saveProgress(emptyRequest({pluginId: 'yt', streamId: 'x'}), 100, 200);
  expect(mockUpdate).not.toHaveBeenCalled();
  await saveProgress(emptyRequest({pluginId: 'vix', streamId: 'x'}), 100, 200);
  expect(mockUpdate).toHaveBeenCalledTimes(1);
});

const plugin = {pluginId: 'yt', name: 'YouTube Music'} as PluginInfo;
const defs = ['a', 'b', 'c'].map(id => ({id, name: `Riga ${id}`, type: 'music'} as CatalogDef));
type Over = Partial<React.ComponentProps<typeof AudioHome>>;
async function home(over: Over = {}) {
  const props = {
    plugin, catalogs: defs, cw: [], L, navOpen: false, inactive: false, refocus: {token: 0, restore: false},
    onOpenNav: jest.fn(), onOpenSearch: jest.fn(), ...over, onOpenItem: jest.fn(),
  };
  let r!: ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<AudioHome {...props} />);
  });
  mounted.push(r);
  await act(async () => {});
  return {r, props, again: (o: Over) => act(() => r.update(<AudioHome {...props} {...o} />))};
}

test('home: rows of covers; ↓ goes to the next one, ↑ on the first to the search', async () => {
  mockCat.mockImplementation(async (_p: string, c: string) => ({items: [song(`${c}1`), song(`${c}2`)], hasMore: false}));
  const {r, props} = await home();
  const text = JSON.stringify(r.toJSON());
  ['Riga a', 'Riga b', 'Riga c'].forEach(t => expect(text).toContain(t));
  expect(mockRows['yt:a1'].takeFocus).toBe(true);
  expect(mockRows['yt:a1'].cards[0].by).toBe('Artista a1');
  act(() => mockRows['yt:a1'].onFocusCard(1, false, false));
  press('down');
  expect(mockRows['yt:b1'].focusRequest).toMatchObject({index: 0});
  expect(mockRows['yt:a1'].focusRequest).toBeNull();
  press('up');
  expect(mockRows['yt:a1'].focusRequest).toMatchObject({index: 1});
  press('up');
  expect(props.onOpenSearch).toHaveBeenCalledTimes(1);
  act(() => mockRows['yt:a1'].onPressCard(1));
  expect(props.onOpenItem.mock.calls[0][0].open.mediaId).toBe('a2');
  expect(props.onOpenItem.mock.calls[0][1].map((i: CatalogItem) => i.id)).toEqual(['a1', 'a2']);
});

test('home: focus asked for while loading goes to the first row to come in', async () => {
  const go: (() => void)[] = [];
  mockCat.mockImplementation((_p: string, c: string) => new Promise(res => go.push(() => res({items: [song(`${c}1`)], hasMore: false}))));
  const {again} = await home({inactive: true, navOpen: true});
  again({inactive: false, refocus: {token: 1, restore: false}});
  await act(async () => go[0]());
  expect(mockRows['yt:a1'].takeFocus).toBe(true);
});

test('home: behind another page the keys do nothing', async () => {
  mockCat.mockImplementation(async (_p: string, c: string) => ({items: [song(`${c}1`)], hasMore: false}));
  const {props} = await home({inactive: true});
  press('down');
  press('up');
  expect(mockRows['yt:b1'].focusRequest).toBeNull();
  expect(props.onOpenSearch).not.toHaveBeenCalled();
});

test('home: a failed load can be tried again; the next page is appended', async () => {
  mockCat.mockRejectedValue(new Error('giù'));
  const {r} = await home();
  expect(JSON.stringify(r.toJSON())).toContain('Non è stato possibile');
  mockCat.mockImplementation(async (_p: string, c: string, page: number) => ({items: [song(`${c}${page}`)], hasMore: page < 2}));
  await act(async () => r.root.findAll(n => n.props.label === 'Riprova')[0].props.onPress());
  await act(async () => mockRows['yt:a1'].loadMore.onLoad());
  expect(mockRows['yt:a1'].cards.map((c: {title: string}) => c.title)).toEqual(['Brano a1', 'Brano a2']);
  expect(mockRows['yt:a1'].loadMore).toBeUndefined();
});

test('home: what was played last comes first', async () => {
  mockCat.mockResolvedValue({items: [], hasMore: false});
  await recentSongs.add('yt', {id: '1', title: 'Uno', artist: 'A', cover: ''});
  await recentSongs.add('yt', {id: '2', title: 'Due', artist: 'B', cover: ''});
  await recentSongs.add('yt', {id: '1', title: 'Uno', artist: 'A', cover: ''});
  await home();
  expect(mockRows['yt:1'].cards.map((c: {title: string}) => c.title)).toEqual(['Uno', 'Due']);
});

test('an album is a list, an artist is rows by section', async () => {
  const onOpen = jest.fn();
  const folder = (items: CatalogItem[]) => {
    let r!: ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(
        <AudioFolder pluginId="yt" items={items} L={L} height={900} refocus={0} startAt={0} onFocusItem={() => {}} onOpen={onOpen} />,
      );
    });
    mounted.push(r);
    return r;
  };
  const list = folder([song('1'), song('2')]);
  expect(JSON.stringify(list.toJSON())).toContain('3:05');
  act(() => list.root.findAll(n => n.props.accessibilityLabel === 'Brano 2' && n.props.onPress)[0].props.onPress());
  expect(onOpen.mock.calls[0][1]).toHaveLength(2);
  const s = JSON.stringify(folder([song('1'), album]).toJSON());
  expect(s).toContain('Brani popolari');
  expect(s).toContain('Album');
  expect(lengthOf(CatalogItem.fromPartial({extra: {duration: '3727'}}))).toBe('1:02:07');
});
