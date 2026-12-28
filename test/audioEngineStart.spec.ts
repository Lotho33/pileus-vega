// Samsung: attaching the MSE player reloads the <audio>, which refuses a
// play() asked for before ("interrupted by a new load request"): the song
// stayed at 0:00. It starts once loaded, unless paused or closed meanwhile.
let mockLoaded: () => void = () => {};
const mockEls: any[] = [];
jest.mock('../src/player/fragmented', () => ({
  DASH_TYPE: 'application/dash+xml',
  fragmentedAudio: async (url: string) => (url.endsWith('.mp3') ? null : 'data:x'),
}));
jest.mock('../src/player/mediaKeys', () => ({mediaControlHandler: () => ({})}));
jest.mock('../src/audio/source', () => jest.requireActual('../src/audio/source.web'));
jest.mock('../src/player/shakaSetup', () => ({
  loadShaka: () => ({
    Player: function () {
      return {
        addEventListener: () => {},
        // Some ticks later, as the real one: after the play().
        attach: (el: any) => new Promise<void>(r => setTimeout(() => r(el.reload()), 0)),
        load: () => new Promise<void>(r => (mockLoaded = () => r())),
        destroy: async () => {},
      };
    },
  }),
}));
jest.mock('@amazon-devices/react-native-w3cmedia', () => ({
  AudioPlayer: function () {
    const el: any = {
      paused: true,
      ended: false,
      src: '',
      initialize: async () => {},
      deinitialize: async () => {},
      addEventListener: () => {},
      plays: 0,
      play: () => {
        el.plays++;
        el.paused = false;
        return new Promise<void>((_, no) => (el.refuse = no));
      },
      pause: () => (el.paused = true),
      reload: () => {
        el.paused = true;
        el.refuse?.(new Error('AbortError'));
      },
    };
    mockEls.push(el);
    return el;
  },
}));
import {AudioEngine} from '../src/audio/engine';

const settle = () => new Promise<void>(r => setTimeout(() => r(), 5));
const start = async (url = 'http://h/song', play = true) => {
  const e = new AudioEngine({onChange: () => {}, onEnded: () => {}, onError: () => {}});
  await e.open(url, {startAt: 0, rate: 1, play, instance: null, keys: {} as any});
  await settle();
  return {e, el: mockEls[mockEls.length - 1]};
};
const load = async () => {
  mockLoaded();
  await settle();
};

test('a song in fragments plays once loaded', async () => {
  const {e} = await start();
  await load();
  expect(e.playing).toBe(true);
});

test('paused while loading: stays still, and plays when asked again', async () => {
  const {e} = await start();
  e.pause();
  await load();
  expect(e.playing).toBe(false);
  e.play();
  expect(e.playing).toBe(true);
});

test('play pressed while loading, on a song opened still', async () => {
  const {e} = await start('http://h/song', false);
  e.play();
  await load();
  expect(e.playing).toBe(true);
});

test('closed while loading: nothing starts', async () => {
  const {e, el} = await start();
  const before = el.plays;
  e.destroy();
  await load();
  expect(el.plays).toBe(before);
});

test('a podcast plays at once', async () => {
  const {e} = await start('http://h/p.mp3');
  expect(e.playing).toBe(true);
});
