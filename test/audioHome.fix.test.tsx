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

import {AudioFolder} from '../src/audio/AudioFolder';
import {audioRequest, lengthOf} from '../src/audio/request';
import {notePlugins} from '../src/core/covers';
import {setVideoCaps} from '../src/core/videoCapsHeader';
import {CatalogItem, ContinueWatchingItem} from '../src/gen/media';
import {computeLayout} from '../src/home/layout';
import {requestForEpisode, stepEpisode} from '../src/player/episodes';
import {emptyRequest, isSong, markStarted, saveProgress} from '../src/player/session';

mockKey = e => act(() => [...mockKeys].forEach(h => h.current(e)));
const L = computeLayout(1920, 1080);
const song = (id: string, artist = `Artista ${id}`) =>
  CatalogItem.fromPartial({
    id,
    title: `Brano ${id}`,
    mediaType: 'music',
    posterUrl: `c${id}.jpg`,
    extra: {artist, duration: '185'},
  });
const album = CatalogItem.fromPartial({
  id: 'alb',
  title: 'Album',
  mediaType: 'music',
  isDir: true,
  extra: {section: 'Album'},
});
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
  notePlugins([
    {pluginId: 'yt', capabilities: ['music'], catalogs: []},
    {pluginId: 'pod', capabilities: ['podcast'], catalogs: []},
  ]);
});

test("a song starts on the server's first format, the songs around it queued", async () => {
  const r = await audioRequest('yt', song('2'), [song('1'), album, song('2'), song('3')]);
  expect(r.streamId).toBe('2:opus');
  expect([r.song, r.artist, r.nav?.index]).toEqual([true, 'Artista 2', 1]);
  expect(r.nav?.episodes.map(e => e.id)).toEqual(['1', '2', '3']);
  const next = await requestForEpisode(r, (await stepEpisode('yt', r.nav!, 2))!);
  expect([next.streamId, next.title, next.artist, next.poster, next.song]).toEqual([
    '3:opus',
    'Brano 3',
    'Artista 3',
    'c3.jpg',
    true,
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
  const ep = CatalogItem.fromPartial({
    id: 'e1',
    title: 'Puntata',
    mediaType: 'podcast',
    showId: 'f1',
    extra: {show_title: 'Show'},
  });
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

test('an album is a list, an artist is rows by section', async () => {
  const onOpen = jest.fn();
  const folder = (items: CatalogItem[]) => {
    let r!: ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(
        <AudioFolder
          pluginId="yt"
          items={items}
          L={L}
          height={900}
          refocus={0}
          startAt={0}
          onFocusItem={() => {}}
          onOpen={onOpen}
        />,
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
