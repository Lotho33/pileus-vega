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
import {firstInView, listLead, listStopped} from '../src/audio/ui';
import {audioHistory} from '../src/audio/history';
import {mixesFrom} from '../src/audio/library';
import {itemSubtitle, mixedKinds, trackItem, trackOf} from '../src/audio/track';
import {catalogCard} from '../src/home/model';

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
const spoken = (): string => sink().props.accessibilityLabel;
/** The title alone: a cover also says what it is. */
const label = () => spoken().split(', ')[0];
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

test('songs: where the list stopped is taken back by the next steps, never by turning round', () => {
  const p = {at: 10, off: 0};
  expect(listLead(p, 10, 40)).toBe(7);
  listStopped(p, 9, 40);
  // Down again: it waits for the cursor, then goes along.
  expect([10, 11, 12, 13, 14].map(i => listLead(p, i, 40))).toEqual([9, 9, 9, 10, 11]);
  listStopped(p, 13, 40);
  // Up at once: no need to wait.
  expect([14, 13, 12].map(i => listLead(p, i, 40))).toEqual([13, 12, 11]);
  // At either end there is nothing to take back.
  listLead(p, 0, 40);
  listStopped(p, 0, 40);
  expect(p.off).toBe(0);
  expect([1, 2, 3, 4].map(i => listLead(p, i, 40))).toEqual([0, 0, 0, 1]);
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
      onToast={() => {}}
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

test('album: «Salva», wrapped under the other buttons, is one ↓ away', async () => {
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
  expect(label()).toBe('Riproduci');
  press('up');
  expect(label()).toBe('Riproduci');
  press('down');
  expect(label()).toBe('Salva');
  press('down');
  expect(label()).toBe('Salva');
  press('up');
  expect(label()).toBe('Riproduci');
  press('right');
  press('up');
  expect(label()).toBe('Casuale');
  press('down');
  press('right');
  expect(label()).toBe('Uno');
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

// ── held OK in the home ─────────────────────────────────────────────────────

const track = (id: string) => trackOf('yt', mockSongs.find(s => s.id === id)!);
const key = (eventType: string, eventKeyAction: number) =>
  act(() => mockKeys.forEach(k => k.current({eventType, eventKeyAction})));
/** The menu is drawn over the page: the last one with the focus. */
const over = () => {
  const all = tree.root.findAll(n => n.props.accessibilityRole === 'button' && !!n.props.onPress);
  return all[all.length - 1].props;
};
/** As the remote does it: down, the long press, then the release with its stray press. */
const hold = () => {
  key('select', 0);
  act(() => over().onLongPress());
  key('select', 1);
  act(() => over().onPress());
};
const okOver = () => {
  key('select', 0);
  act(() => over().onPress());
  key('select', 1);
};
const FORGET = 'Rimuovi dagli ascoltati di recente';
const toForget = () => {
  for (let i = 0; i < 12 && over().accessibilityLabel !== FORGET; i++) {
    press('down');
  }
  expect(over().accessibilityLabel).toBe(FORGET);
};
const home = (onOpen = jest.fn()) =>
  mount(
    <AudioHome
      plugin={plugin}
      cw={[]}
      inactive={false}
      onOpenNav={() => {}}
      onOpenSearch={() => {}}
      onOpen={onOpen}
      onResume={() => {}}
      onToast={() => {}}
    />,
  ).then(() => onOpen);
const settled = () => wait(320);

describe('brano o album', () => {
  const song = CatalogItem.fromPartial({
    id: 's',
    title: "Un gol sotto l'albero",
    mediaType: 'music',
    extra: {artist: 'Banda'},
  });
  const dir = (kind: string, plot: string, mediaType = 'music') =>
    CatalogItem.fromPartial({id: 'd', title: song.title, mediaType, isDir: true, extra: {kind, plot}});

  test('la riga sotto il titolo', () => {
    expect(itemSubtitle(song, true)).toBe('Brano · Banda');
    expect(itemSubtitle(song)).toBe('Banda');
    expect(itemSubtitle(dir('album', 'Banda'), true)).toBe('Album · Banda');
    // Said once, in the plugin's own word.
    expect(itemSubtitle(dir('album', 'Album • Banda • 2024'), true)).toBe('Album · Banda · 2024');
    expect(itemSubtitle(dir('album', 'Singolo • 2024'), true)).toBe('Singolo · 2024');
    expect(itemSubtitle(dir('album', 'EPica'), true)).toBe('Album · EPica');
    expect(itemSubtitle(dir('playlist', ''), true)).toBe('Playlist');
    expect(itemSubtitle(dir('artist', ''), true)).toBe('Artista');
    expect(itemSubtitle(dir('genre', ''), true)).toBe('');
    expect(itemSubtitle(dir('', 'Autore', 'podcast'), true)).toBe('Podcast · Autore');
    expect(itemSubtitle(trackItem({...trackOf('p', song), podcast: true}), true)).toBe('Episodio · Banda');
  });

  test('solo dove i tipi sono diversi', () => {
    expect(mixedKinds([song, song])).toBe(false);
    expect(mixedKinds([song, dir('genre', '')])).toBe(false);
    expect(mixedKinds([song, dir('album', '')])).toBe(true);
  });

  test('nella ricerca, non sui film', () => {
    expect(catalogCard('yt', song, 'poster').by).toBe('Brano · Banda');
    expect(catalogCard('yt', dir('album', 'Banda'), 'poster').by).toBe('Album · Banda');
    expect(catalogCard('m', {...song, mediaType: 'movie'}, 'poster').by).toBeUndefined();
  });

  test('ascoltati di recente: stesso titolo, etichette diverse, anche a voce', async () => {
    audioHistory._reset();
    audioHistory.addRecent(trackOf('yt', song));
    audioHistory.addRecentList('yt', dir('album', 'Banda'));
    await home();
    press('right');
    expect(spoken()).toBe("Un gol sotto l'albero, Album · Banda");
    press('right');
    expect(spoken()).toBe("Un gol sotto l'albero, Brano · Banda");
    // A row of songs only: its title says it.
    press('down');
    expect(spoken()).not.toContain('Brano');
    audioHistory._reset();
  });
});

describe('home: OK tenuto premuto', () => {
  beforeEach(() => {
    audioHistory._reset();
    audioHistory.addRecent(track('Uno'));
    audioHistory.addRecent(track('Due'));
    audioHistory.addRecentList('yt', album);
    audioHistory.savePosition(track('Uno'), 50, 200);
  });
  afterEach(() => audioHistory._reset());

  test('apre il menu, il rilascio non sceglie niente; tolta una voce, tocca alla successiva', async () => {
    const onOpen = await home();
    // The liked songs, always there: nothing to do with them, a held OK opens.
    expect(label()).toBe('Brani che ti piacciono');
    expect(over().onLongPress).toBeUndefined();
    press('right');
    expect(label()).toBe('Album');
    press('right');
    expect(label()).toBe('Due');
    hold();
    expect(onOpen).not.toHaveBeenCalled();
    expect(audioHistory.recent('yt')).toHaveLength(2);
    toForget();
    okOver();
    expect(audioHistory.recent('yt').map(t => t.id)).toEqual(['Uno']);
    expect(audioHistory.recentLists('yt').map(i => i.id)).toEqual(['al']);
    await settled();
    expect(label()).toBe('Uno');
    ok();
    expect(onOpen.mock.calls[0][0].id).toBe('Uno');
  });

  test('una lista, poi tutto: il cursore resta su una voce che c’è; i punti di ripresa restano', async () => {
    await home();
    press('right');
    for (const left of ['Due', 'Uno']) {
      hold();
      toForget();
      okOver();
      await settled();
      expect(label()).toBe(left);
    }
    hold();
    toForget();
    okOver();
    await settled();
    expect(audioHistory.recentLists('yt')).toEqual([]);
    expect(audioHistory.recent('yt')).toEqual([]);
    expect(audioHistory.position('yt', 'Uno')?.at).toBe(50);
    // The last one gone, the one before it.
    expect(label()).toBe('Brani che ti piacciono');
  });

  test('«Rimuovi» solo in quella riga', async () => {
    await home();
    press('down');
    while (label() !== 'Due') {
      press('right');
    }
    hold();
    const seen = new Set<string>();
    for (let i = 0; i < 8; i++) {
      seen.add(over().accessibilityLabel);
      press('down');
    }
    expect([...seen]).toEqual(['Aggiungi ai preferiti']);
  });
});

test('«Fatti per te» segue gli ascoltati di recente', () => {
  const radio = {...track('Uno'), radioId: 'R1'};
  expect(mixesFrom([radio])).toHaveLength(1);
  audioHistory.addRecent(track('Uno'));
  const before = audioHistory.version();
  audioHistory.forget(track('Uno'));
  expect(audioHistory.version()).toBeGreaterThan(before);
  expect(mixesFrom(audioHistory.recent('yt'))).toEqual([]);
});
