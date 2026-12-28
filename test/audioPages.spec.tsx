// The music pages driven with the remote: the rows, an album, the player.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {CatalogItem, PluginInfo} from '../src/gen/media';

const mockKeys = new Set<{current: (e: {eventType: string; eventKeyAction: number}) => void}>();
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const R = require('react');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: Record<string, unknown>) => R.createElement(actual.View, p),
    useTVEventHandler: (fn: never) => {
      const ref = R.useRef(fn);
      ref.current = fn;
      R.useEffect(() => {
        mockKeys.add(ref);
        return () => void mockKeys.delete(ref);
      }, []);
    },
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
    AppState: {currentState: 'active', addEventListener: () => {}, removeEventListener: () => {}},
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 1, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

const mockSongs = ['Uno', 'Due', 'Tre'].map(id =>
  CatalogItem.fromPartial({id, title: id, mediaType: 'music', extra: {artist: 'Banda', duration: '200'}}),
);
const album = CatalogItem.fromPartial({id: 'al', title: 'Album', mediaType: 'music', isDir: true});
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {
    creds: {profileId: 'p1'},
    origin: 'http://127.0.0.1:9099',
    getCatalog: async (_: string, id: string) => ({
      items: id === 'top' ? mockSongs : [{...mockSongs[0], id: 'al', title: 'Album', isDir: true}],
    }),
    getPlaylists: async () => [],
    browse: async () => ({items: mockSongs}),
    getDetails: async () => ({}),
    getStreams: async () => new Promise(() => {}),
    getContinueWatching: async () => [],
    releasePlayback: async () => {},
  },
}));

import {AudioHome} from '../src/audio/AudioHome';
import {AudioList} from '../src/audio/AudioList';
import {audio} from '../src/audio/controller';
import {NowPlaying} from '../src/audio/NowPlaying';
import {firstInView} from '../src/audio/ui';
import {trackOf} from '../src/audio/track';

const plugin = PluginInfo.fromPartial({
  pluginId: 'yt',
  name: 'Musica',
  capabilities: ['music'],
  catalogs: [
    {id: 'top', name: 'Tendenze', type: 'music'},
    {id: 'new', name: 'Novità', type: 'music'},
  ],
});

let tree: TestRenderer.ReactTestRenderer;
const wait = (ms = 0) => act(async () => void (await new Promise<void>(r => setTimeout(() => r(), ms))));
const mount = async (e: React.ReactElement) => {
  act(() => {
    tree = TestRenderer.create(e);
  });
  await wait();
};
const press = (eventType: string) =>
  act(() => {
    mockKeys.forEach(k => k.current({eventType, eventKeyAction: 0}));
    mockKeys.forEach(k => k.current({eventType, eventKeyAction: 1}));
  });
/** The only thing with the focus: what OK does, and what it is called. */
const sink = () => tree.root.findAll(n => n.props.accessibilityRole === 'button' && !!n.props.onPress)[0];
const label = () => sink().props.accessibilityLabel;
const ok = () => act(() => sink().props.onPress());

afterEach(() => {
  act(() => {
    tree?.unmount();
    audio.stop();
  });
});

test('a row stays still until the cursor is a card from its edge', () => {
  let first = 0;
  const go = (cols: number[]) => cols.map(c => (first = firstInView(first, c, 7, 12)));
  expect(go([0, 3, 5, 6, 7, 11])).toEqual([0, 0, 0, 1, 2, 5]);
  expect(go([10, 7, 6, 5, 0])).toEqual([5, 5, 5, 4, 0]);
  expect(firstInView(4, 2, 7, 5)).toBe(0);
});

test('home: the rows, each with its own place, and the menu on the left edge', async () => {
  const onOpenNav = jest.fn();
  const onOpen = jest.fn();
  await mount(
    <AudioHome
      plugin={plugin}
      cw={[]}
      inactive={false}
      onOpenNav={onOpenNav}
      onOpenSearch={() => {}}
      onOpen={onOpen}
      onResume={() => {}}
    />,
  );
  // "Ascoltati di recente" has the liked songs, on a server with La mia lista.
  while (label() !== 'Uno') {
    press('down');
  }
  press('right');
  expect(label()).toBe('Due');
  press('down');
  expect(label()).toBe('Album');
  press('up');
  expect(label()).toBe('Due');
  ok();
  expect(onOpen.mock.calls[0][0].id).toBe('Due');
  press('left');
  expect(onOpenNav).not.toHaveBeenCalled();
  press('left');
  expect(onOpenNav).toHaveBeenCalledTimes(1);
});

test('album: → goes to the songs, OK plays from there', async () => {
  const onPlay = jest.fn();
  await mount(
    <AudioList
      pluginId="yt"
      item={album}
      covered={false}
      onBack={() => {}}
      onOpen={() => {}}
      onPlay={onPlay}
      onToast={() => {}}
    />,
  );
  expect(label()).toBe('Riproduci');
  while (label() !== 'Uno') {
    press('right');
  }
  press('down');
  ok();
  expect(onPlay).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({id: 'Due'})]), {
    index: 1,
    source: expect.objectContaining({title: 'Album'}),
  });
});

test('player: buttons, the bar above them, the queue beside', async () => {
  audio.play(
    mockSongs.map(s => ({
      pluginId: 'yt',
      id: s.id,
      title: s.title,
      subtitle: 'Banda',
      cover: '',
      podcast: false,
      duration: 200,
      showId: '',
      airDate: '',
      notes: '',
      radioId: '',
      extra: {},
    })),
  );
  await mount(<NowPlaying covered={false} onBack={() => {}} onOpen={() => {}} onToast={() => {}} />);
  expect(label()).toBe('Pausa');
  press('up');
  press('right');
  press('right');
  await wait(500);
  expect(audio.position).toBe(20);
  press('down');
  while (label() !== 'Coda') {
    press('right');
  }
  ok();
  expect(label()).toBe('Due');
  press('down');
  ok();
  expect(audio.track?.id).toBe('Tre');
});

test('album: → on a song opens its menu; ← goes back to it', async () => {
  const onToast = jest.fn();
  audio.play([trackOf('yt', mockSongs[0])]);
  await mount(
    <AudioList
      pluginId="yt"
      item={album}
      covered={false}
      onBack={() => {}}
      onOpen={() => {}}
      onPlay={() => {}}
      onToast={onToast}
    />,
  );
  while (label() !== 'Uno') {
    press('right');
  }
  press('down');
  press('right');
  // The menu is drawn over the page: the last one with the focus.
  const top = () => {
    const all = tree.root.findAll(n => n.props.accessibilityRole === 'button' && !!n.props.onPress);
    return all[all.length - 1].props;
  };
  expect(top().accessibilityLabel).toBe('Aggiungi alla coda');
  press('down');
  expect(top().accessibilityLabel).toBe('Ascolta subito dopo');
  expect(label()).toBe('Due');
  press('up');
  act(() => top().onPress());
  expect(onToast).toHaveBeenLastCalledWith('Aggiunto alla coda');
  expect(audio.queue.queued.map(e => e.track.id)).toEqual(['Due']);
  await wait(400);
  expect(top().accessibilityLabel).toBe('Due');
  // Once is enough.
  press('right');
  act(() => top().onPress());
  expect(onToast).toHaveBeenLastCalledWith('È già in coda');
  expect(audio.queue.queued).toHaveLength(1);
  await wait(400);
  press('menu');
  press('left');
  await wait(400);
  expect(top().accessibilityLabel).toBe('Due');
});

test('a long list: the next page comes near the end, the cursor stays', async () => {
  const many = (from: number, n: number) =>
    Array.from({length: n}, (_, i) =>
      CatalogItem.fromPartial({id: `e${from + i}`, title: `Puntata ${from + i}`, mediaType: 'podcast'}),
    );
  const asked: number[] = [];
  const api = jest.requireMock('../src/core/api').mycelium;
  const was = api.browse;
  api.browse = async (_p: string, _id: string, _c = '', page = 1) => {
    asked.push(page);
    return page === 1 ? {items: many(0, 15), hasMore: true} : {items: many(15, 5), hasMore: false};
  };
  await mount(
    <AudioList
      pluginId="yt"
      item={album}
      covered={false}
      onBack={() => {}}
      onOpen={() => {}}
      onPlay={() => {}}
      onToast={() => {}}
    />,
  );
  while (label() !== 'Puntata 0') {
    press('right');
  }
  expect(asked).toEqual([1]);
  for (let i = 0; i < 19; i++) {
    press('down');
    await wait();
    expect(label()).toBe(`Puntata ${i + 1}`);
  }
  expect(asked).toEqual([1, 2]);
  api.browse = was;
});
