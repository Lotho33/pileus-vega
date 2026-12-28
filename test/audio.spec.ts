// The logic behind music and podcasts: queue, words, cards, the player.
import AsyncStorage from '@amazon-devices/react-native-async-storage__async-storage';
import {CatalogItem, PluginInfo} from '../src/gen/media';
import {audioHistory, loadAudioHistory} from '../src/audio/history';
import {lineAt, lyricsFromBody, parseLyrics} from '../src/audio/lyrics';
import {AudioQueue} from '../src/audio/queue';
import {AudioTrack, fmtDate, fmtLength, fmtTime, pluginAudioKind, trackItem, trackOf} from '../src/audio/track';
import {mixesFrom} from '../src/audio/library';
import {GrpcError, GrpcStatus} from '../src/core/grpcWeb';

const mockApi = {
  creds: {profileId: 'p1'},
  getStreams: jest.fn(),
  resolveStream: jest.fn(),
  browse: jest.fn(),
  getContinueWatching: jest.fn(async () => [] as unknown[]),
  releasePlayback: jest.fn(async () => {}),
};
jest.mock('../src/core/api', () => ({
  __esModule: true,
  get mycelium() {
    return mockApi;
  },
}));
const mockUpdate = jest.fn(async (_: unknown) => null as unknown);
const mockDelete = jest.fn(async (..._: unknown[]) => {});
jest.mock('../src/core/cwOffline', () => ({
  __esModule: true,
  updateProgress: (r: unknown) => mockUpdate(r),
  deleteProgress: (...a: unknown[]) => mockDelete(...a),
}));

/** The sound, by hand. */
class MockPlayer {
  static all: MockPlayer[] = [];
  src = '';
  currentTime = 0;
  duration = NaN;
  playbackRate = 1;
  paused = true;
  ended = false;
  dead = false;
  private on: {[k: string]: (() => void)[]} = {};
  constructor() {
    MockPlayer.all.push(this);
  }
  async initialize() {}
  async deinitialize() {
    this.dead = true;
  }
  addEventListener(t: string, f: () => void) {
    (this.on[t] = this.on[t] ?? []).push(f);
  }
  fire(t: string) {
    this.on[t]?.forEach(f => f());
  }
  play() {
    this.paused = false;
  }
  pause() {
    this.paused = true;
  }
  /** The file is there. */
  ready(duration: number) {
    this.duration = duration;
    this.fire('loadedmetadata');
  }
}
jest.mock('@amazon-devices/react-native-w3cmedia', () => ({
  __esModule: true,
  get AudioPlayer() {
    return MockPlayer;
  },
}));

// After the mocks.
const {AudioController} = require('../src/audio/controller') as typeof import('../src/audio/controller');

const song = (id: string, more: {[k: string]: string} = {}): AudioTrack =>
  trackOf('yt', CatalogItem.fromPartial({id, title: id, mediaType: 'music', extra: {artist: `A ${id}`, ...more}}));
const episode = (id: string) =>
  trackOf(
    'pod',
    CatalogItem.fromPartial({id, title: id, mediaType: 'podcast', showId: 'show', extra: {show_title: 'S'}}),
  );
const flush = async () => {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
};
const last = () => MockPlayer.all[MockPlayer.all.length - 1];

beforeEach(async () => {
  MockPlayer.all = [];
  jest.clearAllMocks();
  mockApi.creds.profileId = 'p1';
  mockApi.getStreams.mockImplementation(async (_p, id) => [
    {id: `${id}:opus`, label: 'Opus'},
    {id: `${id}:aac`, label: 'AAC'},
  ]);
  mockApi.resolveStream.mockImplementation(async r => ({resolvedUrl: `http://s/${r.streamId}`}));
  mockApi.browse.mockResolvedValue({items: []});
  mockApi.getContinueWatching.mockResolvedValue([]);
  audioHistory._reset();
  await AsyncStorage.clear?.();
  await loadAudioHistory();
});

describe('queue', () => {
  test('shuffle keeps the song playing first, and off puts the order back', () => {
    const q = new AudioQueue(() => 0);
    q.set(
      ['a', 'b', 'c', 'd'].map(i => song(i)),
      2,
      true,
    );
    expect(q.current?.track.id).toBe('c');
    expect(q.index).toBe(0);
    expect(q.entries.map(e => e.track.id).sort()).toEqual(['a', 'b', 'c', 'd']);
    q.setShuffle(false);
    expect(q.entries.map(e => e.track.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(q.index).toBe(2);
  });
  test('repeat all goes round, off ends', () => {
    const q = new AudioQueue();
    q.set([song('a'), song('b')], 1);
    expect(q.next).toBeNull();
    q.repeat = 'all';
    expect(q.next?.track.id).toBe('a');
  });
});

describe('queued by hand', () => {
  const ids = (q: AudioQueue) => q.entries.map(e => e.track.id);
  const start = () => {
    const q = new AudioQueue(() => 0);
    q.set(
      ['a', 'b', 'c', 'd'].map(i => song(i)),
      1,
    );
    return q;
  };
  test('before the rest, once each, along with a jump and a shuffle', () => {
    const q = start();
    q.enqueue(song('x'));
    q.enqueue(song('y'));
    expect(q.enqueue(song('x'))).toBeNull();
    expect(ids(q)).toEqual(['a', 'b', 'x', 'y', 'c', 'd']);
    q.playNext(song('y'));
    expect(ids(q)).toEqual(['a', 'b', 'y', 'x', 'c', 'd']);
    q.setShuffle(true);
    expect(ids(q).slice(0, 3)).toEqual(['b', 'y', 'x']);
    q.setShuffle(false);
    expect(ids(q)).toEqual(['a', 'b', 'y', 'x', 'c', 'd']);
    q.moveTo(q.next!);
    q.moveTo(q.entries[q.entries.length - 1]);
    expect(ids(q)).toEqual(['a', 'b', 'y', 'c', 'd', 'x']);
    q.remove(q.next!);
    expect(q.next).toBeNull();
  });
  test('another album: still first; stop forgets them', () => {
    const q = start();
    q.enqueue(song('x'));
    q.set([song('1'), song('2')]);
    expect(ids(q)).toEqual(['1', 'x', '2']);
    q.goOnWith([song('r')]);
    expect(ids(q)).toEqual(['1', 'x', 'r']);
    q.clear();
    expect(q.entries).toEqual([]);
  });
});

describe('words', () => {
  test('LRC, with a line sung twice', () => {
    const l = parseLyrics('[ar:X]\n[00:10.50]uno\n[00:05.00][00:20.00]due')!;
    expect(l.synced).toBe(true);
    expect(l.lines.map(x => x.text)).toEqual(['due', 'uno', 'due']);
    expect(lineAt(l, 4)).toBe(-1);
    expect(lineAt(l, 11)).toBe(1);
  });
  test('a take of another length gives no timing', () => {
    const body = JSON.stringify([{duration: 300, syncedLyrics: '[00:01.00]live', plainLyrics: 'testo'}]);
    expect(lyricsFromBody(body, 200)).toEqual({synced: false, lines: [{at: -1, text: 'testo'}]});
    expect(lyricsFromBody(body, 301)?.synced).toBe(true);
  });
});

test('what a plugin is for', () => {
  const p = (o: Partial<PluginInfo>) => pluginAudioKind(PluginInfo.fromPartial({pluginId: 'x', ...o}));
  expect(p({capabilities: ['podcast']})).toBe('podcast');
  expect(p({catalogs: [{type: 'music'}] as never})).toBe('music');
  expect(p({catalogs: [{type: 'music'}, {type: 'movie'}] as never})).toBeNull();
});

test('a track and its card say the same', () => {
  const t = {...song('a', {radio_id: 'r'}), duration: 61};
  expect(trackOf('yt', trackItem(t))).toMatchObject({id: 'a', subtitle: 'A a', duration: 61, radioId: 'r'});
  expect([fmtTime(3725), fmtLength(6420), fmtDate('2024-12-23', new Date(2026, 1, 1))]).toEqual([
    '1:02:05',
    '1 h 47 min',
    '23 dic 2024',
  ]);
});

test('one mix per artist, and only of songs with a radio', () => {
  const s = (id: string, artist: string, radio = 'r' + id) => song(id, {artist, radio_id: radio});
  expect(mixesFrom([s('1', 'X, Y'), s('2', 'X'), s('3', 'Z', ''), s('4', 'W')]).map(i => i.title)).toEqual([
    'Mix di X',
    'Mix di W',
  ]);
});

describe('player', () => {
  test('plays AAC first, then goes on by itself', async () => {
    const c = new AudioController();
    c.play([song('a'), song('b')]);
    await flush();
    expect(last().src).toBe('http://s/a:aac');
    last().ready(100);
    expect(c.loading).toBe(false);
    expect(c.playing).toBe(true);
    expect(audioHistory.recent('yt').map(t => t.id)).toEqual(['a']);
    const first = last();
    first.fire('ended');
    await flush();
    expect(first.dead).toBe(true);
    expect(last().src).toBe('http://s/b:aac');
  });

  test('a format the TV refuses: the other one', async () => {
    mockApi.getStreams.mockResolvedValue([
      {id: 'a:opus', label: 'Opus'},
      {id: 'a:ogg', label: 'Vorbis'},
    ]);
    const c = new AudioController();
    c.play([song('a')]);
    await flush();
    expect(last().src).toBe('http://s/a:opus');
    last().fire('error');
    await flush();
    expect(last().src).toBe('http://s/a:ogg');
    last().ready(10);
    expect(c.error).toBe('');
  });

  test('a single song goes on with its radio, without itself', async () => {
    mockApi.browse.mockResolvedValue({
      items: ['a', 'b', 'c'].map(id => CatalogItem.fromPartial({id, title: id, mediaType: 'music'})),
    });
    const c = new AudioController();
    c.play([song('a', {radio_id: 'radio'})]);
    await flush();
    expect(c.queue.entries.map(e => e.track.id)).toEqual(['a', 'b', 'c']);
  });

  test('an episode starts where another device left it, and is saved', async () => {
    mockApi.getContinueWatching.mockResolvedValue([
      {pluginId: 'pod', mediaId: 'e', progressTime: 600, totalTime: 3600},
    ]);
    const c = new AudioController();
    c.play([episode('e')]);
    await flush();
    last().ready(3600);
    expect(last().currentTime).toBe(600);
    last().currentTime = 700;
    c.pause();
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({mediaId: 'e', parentId: 'show', currentPosition: 700, totalDuration: 3600}),
    );
    last().currentTime = 3500;
    c.stop();
    expect(mockDelete).toHaveBeenCalledWith('pod', 'e');
  });

  test('playing elsewhere: said, not skipped; "Riproduci qui" takes over', async () => {
    mockApi.resolveStream.mockRejectedValueOnce(new GrpcError(GrpcStatus.ABORTED, 'altrove'));
    const c = new AudioController();
    c.play([song('a'), song('b')]);
    await flush();
    expect(c.elsewhere).toBe(true);
    expect(c.track?.id).toBe('a');
    c.retry();
    await flush();
    expect(mockApi.resolveStream).toHaveBeenLastCalledWith(
      expect.objectContaining({takeOver: true}),
      expect.anything(),
    );
  });

  test('a film takes the sound; the song resumes where it was', async () => {
    const c = new AudioController();
    c.play([song('a')]);
    await flush();
    last().ready(200);
    last().currentTime = 42;
    c.releaseForVideo();
    expect(last().dead).toBe(true);
    expect(c.playing).toBe(false);
    expect(c.position).toBe(42);
    c.resume();
    await flush();
    last().ready(200);
    expect(last().currentTime).toBe(42);
  });

  test('nothing is kept without a profile, nor shown to another', async () => {
    audioHistory.addRecent(song('a'));
    mockApi.creds.profileId = 'p2';
    expect(audioHistory.recent('yt')).toEqual([]);
    mockApi.creds.profileId = '';
    audioHistory.addRecent(song('b'));
    expect(audioHistory.recent('yt')).toEqual([]);
  });
});
