// The subtitle the menu says is on must be the one the TV shows. AVPlay takes
// a choice on HLS only once it plays, and starts every open (a new quality,
// the next episode) on the first of the list.

import {AvplayEngine} from '../web/avplay';

const text = (...names: string[]) => [
  {index: 0, type: 'VIDEO', extra_info: '{}'},
  {index: 1, type: 'AUDIO', extra_info: '{"language":"ita"}'},
  {index: 2, type: 'AUDIO', extra_info: '{"language":"eng"}'},
  ...names.map((n, i) => ({index: i + 3, type: 'TEXT', extra_info: JSON.stringify({track_lang: n})})),
];

function fakeTv() {
  let state = 'NONE';
  const tv = {
    tracks: text('ita', 'eng', 'forced-ita'),
    shown: 3,
    audio: 1,
    silent: true,
    refuse: 0,
    open: () => {
      state = 'IDLE';
      tv.shown = 3;
      tv.audio = 1;
      tv.silent = false;
    },
    prepareAsync: (ok: () => void) => {
      state = 'READY';
      ok();
    },
    play: () => {
      state = 'PLAYING';
    },
    stop: () => {
      state = 'IDLE';
    },
    close: () => {
      state = 'NONE';
    },
    getState: () => state,
    setListener: () => {},
    setStreamingProperty: () => {},
    setBufferingParam: () => {},
    setSpeed: () => {},
    setSilentSubtitle: (v: boolean) => {
      tv.silent = v;
    },
    setSelectTrack: (type: string, i: number) => {
      if (state !== 'PLAYING' && state !== 'PAUSED') {
        return; // ignored without a word
      }
      if (tv.refuse > 0) {
        tv.refuse--;
        throw new Error('InvalidStateError');
      }
      if (type === 'TEXT') {
        tv.shown = i;
      } else {
        tv.audio = i;
      }
    },
    getTotalTrackInfo: () => tv.tracks,
    getCurrentStreamInfo: () => [
      {index: tv.audio, type: 'AUDIO'},
      {index: tv.shown, type: 'TEXT'},
    ],
  };
  return tv;
}

let tv: ReturnType<typeof fakeTv>;
let e: AvplayEngine;
/** What the viewer reads (null: nothing), and what the menu says. */
const seen = () => (tv.silent ? null : tv.shown);
const said = () => e.textTracks().find(t => t.active)?.id;
const start = async (url: string) => {
  await e.open(url);
  (e as any).surface = 's';
  e.play();
};

beforeEach(() => {
  jest.useFakeTimers();
  tv = fakeTv();
  ((globalThis as any).window.webapis ??= {}).avplay = tv;
  e = new AvplayEngine();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  delete (globalThis as any).window.webapis.avplay;
  jest.useRealTimers();
});

it('forced ones chosen before it plays: shown once it does', async () => {
  e.on('tracks', () => {
    if (!said()) {
      e.selectText(e.textTracks().find(t => t.forced)!.id);
    }
  });
  await e.open('http://s/1.mp4');
  expect(seen()).toBeNull();
  (e as any).surface = 's';
  e.play();
  expect([said(), seen()]).toEqual(['t5', 5]);
});

it('the stream reopened under an episode keeps subtitles and audio', async () => {
  await start('http://s/1.mp4');
  e.selectText('t5');
  e.selectAudio('a2');
  await start('http://s/1.mp4');
  expect([said(), seen(), tv.audio]).toEqual(['t5', 5, 2]);
});

it('the next episode: the same subtitles, wherever they are in its list', async () => {
  await start('http://s/1.mp4');
  e.selectText('t5');
  tv.tracks = text('ita', 'forced-ita');
  await start('http://s/2.mp4');
  expect([said(), seen()]).toEqual(['t4', 4]);
  // None like them: off, and said so.
  tv.tracks = text('ita');
  await start('http://s/3.mp4');
  expect([said(), seen()]).toEqual([undefined, null]);
});

it('refused while buffering: asked again; for good: not said to be on', async () => {
  await start('http://s/1.mp4');
  tv.refuse = 2;
  e.selectText('t4');
  expect(seen()).toBeNull();
  jest.advanceTimersByTime(3000);
  expect([said(), seen()]).toEqual(['t4', 4]);
  tv.refuse = 99;
  e.selectText('t5');
  jest.advanceTimersByTime(10000);
  expect([said(), seen()]).toEqual([undefined, null]);
});

// setSpeed answers "ok" to 1.25 and plays on at 1: a menu that offered it
// would show a speed the film isn't at.
test('AVPlay offers, and claims, normal speed only', () => {
  const e = new AvplayEngine();
  e.setRate(1.5);
  expect(e.speeds).toEqual([1]);
  expect(e.playbackRate).toBe(1);
});

it('more subtitles than AVPlay survives: refused before it sees them', async () => {
  const list = (n: number) =>
    ['#EXTM3U']
      .concat(
        Array.from({length: n}, (_, i) => `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="S${i}",URI="${i}.m3u8"`),
      )
      .concat('#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480,SUBTITLES="s"', 'v.m3u8')
      .join('\n');
  const before = globalThis.fetch;
  const open = jest.spyOn(tv, 'open');
  try {
    globalThis.fetch = (async () => ({ok: true, text: async () => list(32)})) as any;
    await e.open('http://s/32.m3u8');
    expect(open).toHaveBeenCalledTimes(1);
    globalThis.fetch = (async () => ({ok: true, text: async () => list(33)})) as any;
    await expect(e.open('http://s/33.m3u8')).rejects.toThrow('33');
    expect(open).toHaveBeenCalledTimes(1);
  } finally {
    globalThis.fetch = before;
  }
});
