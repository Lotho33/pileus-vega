import {setVideoCaps, videoCapsHeader} from '../src/core/videoCapsHeader';
import {initVideoCaps} from '../src/core/videoCaps';
import {mycelium} from '../src/core/api';

jest.mock('@amazon-devices/react-native-w3cmedia', () => ({
  decodingInfo: jest.fn(),
  MediaSource: {isTypeSupported: jest.fn()},
}));

// Same instance videoCaps.ts caches in its module-level `decodingInfo`.
const w3c = require('@amazon-devices/react-native-w3cmedia');

/** Drain the microtask queue (fake timers fake setImmediate as well). */
const drain = async () => {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
};

describe('x-client-caps detection (Vega)', () => {
  beforeEach(() => {
    setVideoCaps(undefined);
    mycelium.creds.jwt = '';
    w3c.decodingInfo.mockReset();
    w3c.MediaSource.isTypeSupported.mockReset();
    w3c.MediaSource.isTypeSupported.mockImplementation((t: string) => t.includes('mp4a.40.2'));
  });

  afterEach(() => {
    jest.useRealTimers();
    setVideoCaps(undefined);
  });

  it('a detection slower than 3 s is lost for the whole session, with no retry', async () => {
    jest.useFakeTimers();
    let calls = 0;
    w3c.decodingInfo.mockImplementation(() => {
      calls += 1;
      // The first (4K) probe answers at 3200 ms, past the 3 s bound.
      return calls === 1
        ? new Promise(resolve => setTimeout(() => resolve({supported: true}), 3200))
        : Promise.resolve({supported: true});
    });
    mycelium.creds.jwt = 'jwt';
    // Fire and forget, as index.js does: the test drives the clock.
    initVideoCaps().catch(() => {});

    await jest.advanceTimersByTimeAsync(3100);
    await drain();
    // The bound has fired: nothing is sent yet.
    expect(videoCapsHeader()).toBeUndefined();
    expect(mycelium.creds.metadata()['x-client-caps']).toBeUndefined();

    await jest.advanceTimersByTimeAsync(600);
    await drain();
    expect(w3c.decodingInfo).toHaveBeenCalledTimes(2);
    // The answer did arrive: it must not be thrown away for the whole session.
    expect(videoCapsHeader()).toBe('hdr=1;hevc=1;h=2160;a=aac');
    expect(mycelium.creds.metadata()['x-client-caps']).toBe('hdr=1;hevc=1;h=2160;a=aac');
  });

  it('a platform that errors is reported as a definite "1080p SDR only"', async () => {
    w3c.decodingInfo.mockImplementation(() => Promise.reject(new TypeError('native error')));
    w3c.MediaSource.isTypeSupported.mockImplementation(() => {
      throw new Error('module not ready');
    });
    await initVideoCaps();
    // A rejection is not a "no": say nothing rather than tailor to 1080p SDR.
    expect(videoCapsHeader()).toBeUndefined();
    expect(mycelium.creds.metadata()['x-client-caps']).toBeUndefined();
  });

  it('a real "not supported" is still reported', async () => {
    w3c.decodingInfo.mockImplementation(() => Promise.resolve({supported: false}));
    await initVideoCaps();
    expect(videoCapsHeader()).toBe('hdr=0;hevc=0;h=1080;a=aac');
  });
});
