// Regression (audit: "open() blocca fino a 1200 ms sull'upstream prima di
// iniziare a caricare il flusso"): open() awaited monitor.first(1200) before
// shaka.load(), so with a cold /proxy/upstream the player sat on the spinner
// (D-pad dead) for the whole wait — and on the slow path the wait bought
// nothing, since first() then returned 0 and the cap arrived later anyway
// through onUpstreamCap(). Here the upstream answer never comes while open()
// runs: load() must have been called all the same, and the cap must still be
// applied when the answer finally lands.

const spy = {loads: [] as string[], configure: [] as any[]};

jest.mock('@amazon-devices/react-native-async-storage__async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => {}),
}));

jest.mock('@amazon-devices/react-native-w3cmedia', () => ({
  VideoPlayer: class {
    autoplay = false;
    paused = true;
    playbackRate = 1;
    videoWidth = 0;
    videoHeight = 0;
    async initialize() {}
    addEventListener() {}
    removeEventListener() {}
    play() {}
    pause() {}
  },
}));

jest.mock('../src/player/shakaSetup', () => ({
  loadShaka: () => ({
    Player: class {
      private handlers = new Map<string, Array<() => void>>();
      constructor(_v: unknown) {}
      configure(c: any) {
        spy.configure.push(c);
      }
      getConfiguration() {
        return {adaptationSetCriteriaFactory: () => () => undefined, abr: {enabled: true}};
      }
      addEventListener(type: string, cb: () => void) {
        this.handlers.set(type, cb as any);
      }
      getNetworkingEngine() {
        return {clearAllRequestFilters() {}, registerRequestFilter() {}};
      }
      async load(url: string) {
        spy.loads.push(url);
      }
      getVariantTracks() {
        return [];
      }
      getAudioTracks() {
        return [];
      }
      getTextTracks() {
        return [];
      }
      getStats() {
        return null;
      }
    },
  }),
}));

import {PlayerEngine} from '../src/player/shakaEngine';

const URL = 'http://h/proxy/playlist.m3u8?uid=u';

describe('open() against a slow /proxy/upstream', () => {
  beforeEach(() => {
    spy.loads = [];
    spy.configure = [];
  });
  afterEach(() => {
    (globalThis as any).fetch = undefined;
  });

  it('starts load() without waiting for the upstream answer, and still caps ABR on it', async () => {
    let answer: (r: any) => void = () => {};
    (globalThis as any).fetch = () =>
      new Promise(resolve => {
        answer = resolve;
      });
    const e = new PlayerEngine();
    await e.init();
    const opening = e.open(URL, {headers: {}});
    // Far past any local await, nowhere near the 1200 ms ceiling.
    await new Promise<void>(r => setTimeout(() => r(), 60));
    console.log(`MEASURE loads after 60 ms with no upstream answer: ${spy.loads.length}`);
    expect(spy.loads).toEqual([URL]);
    // The cap still lands when the answer comes (720p), through onUpstreamCap.
    answer({status: 200, json: async () => ({kbps: 3000, max_height: 720})});
    await opening;
    await new Promise<void>(r => setTimeout(() => r(), 20));
    const capped = spy.configure.some(c => c?.abr?.restrictions && (c.abr.restrictions as any).maxHeight === 720);
    expect(capped).toBe(true);
    await e.destroy();
  });

  it('a first answer that never comes does not lift the cap a poll has set', async () => {
    (globalThis as any).fetch = () => new Promise(() => {});
    const e = new PlayerEngine();
    await e.init();
    await e.open(URL, {headers: {}});
    const upstream = (e as any).upstream;
    (e as any).onUpstreamCap(upstream, 720);
    await new Promise<void>(r => setTimeout(() => r(), 1300));
    expect((e as any).upstreamCap).toBe(720);
    await e.destroy();
  });
});
