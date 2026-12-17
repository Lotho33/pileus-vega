import {abrRestrictions} from '../src/player/quality';
import {combineCaps, upstreamEndpoint, UpstreamSpeedMonitor} from '../src/player/upstream';

jest.mock('@amazon-devices/react-native-async-storage__async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => {}),
}));

const flush = () => new Promise<void>(r => setImmediate(() => r()));

describe('upstream speed', () => {
  test('the endpoint sits next to the stream /proxy/ path, prefix kept', () => {
    expect(upstreamEndpoint('http://10.0.0.204:8000/proxy/abc/master.m3u8?uid=s1&x=2')).toBe(
      'http://10.0.0.204:8000/proxy/upstream?uid=s1',
    );
    expect(upstreamEndpoint('https://h.example/myc/proxy/a/b.m3u8?x=1&uid=tok')).toBe(
      'https://h.example/myc/proxy/upstream?uid=tok',
    );
  });

  test('no endpoint off a proxy session', () => {
    expect(upstreamEndpoint('http://h/proxy/a.m3u8')).toBeNull();
    expect(upstreamEndpoint('http://h/stream.m3u8?uid=1')).toBeNull();
    expect(upstreamEndpoint('/local/file.mp4')).toBeNull();
  });

  test('polls while active, hands every answer, stops on 404', async () => {
    jest.useFakeTimers();
    try {
      const answers = [
        {status: 200, json: async () => ({kbps: 3000, max_height: 720})},
        {status: 404, json: async () => ({})},
      ];
      const fetchFn = jest.fn(async () => answers.shift()!);
      const got: number[] = [];
      let active = false;
      const m = UpstreamSpeedMonitor.forStream(
        'http://h/proxy/a.m3u8?uid=u',
        h => got.push(h),
        () => active,
        5000,
        fetchFn,
      )!;
      m.start();
      jest.advanceTimersByTime(5000);
      expect(fetchFn).not.toHaveBeenCalled(); // paused
      active = true;
      jest.advanceTimersByTime(5000);
      jest.useRealTimers();
      await flush();
      await flush();
      expect(got).toEqual([720]);
      m.poke();
      await flush();
      await flush();
      expect(fetchFn).toHaveBeenCalledTimes(2);
      m.poke(); // stopped after the 404
      await flush();
      expect(fetchFn).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  test('first() answers before playback, 0 when it is slow or missing', async () => {
    const fast = new UpstreamSpeedMonitor(
      'e',
      () => {},
      () => true,
      5000,
      async () => ({
        status: 200,
        json: async () => ({kbps: 9000, max_height: 1080}),
      }),
    );
    expect(await fast.first(500)).toBe(1080);
    const slow = new UpstreamSpeedMonitor(
      'e',
      () => {},
      () => true,
      5000,
      () => new Promise(() => {}),
    );
    expect(await slow.first(20)).toBe(0);
  });

  test('caps combine; ABR keeps the preference box, tightened to the measure', () => {
    expect(combineCaps(0, 0)).toBe(0);
    expect(combineCaps(1080, 0)).toBe(1080);
    expect(combineCaps(0, 720)).toBe(720);
    expect(combineCaps(720, 1080)).toBe(720);
    expect(abrRestrictions(1080, 720)).toEqual({maxHeight: 720, maxWidth: 1920});
    expect(abrRestrictions(0, 544)).toEqual({maxHeight: 544, maxWidth: Infinity});
    expect(abrRestrictions(720, 0)).toEqual({maxHeight: 720, maxWidth: 1280});
  });
});
