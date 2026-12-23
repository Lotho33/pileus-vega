import * as perf from '../src/core/perf';

// The frame monitor's own timer: counting the FRAME_MS timeouts it schedules
// shows whether the 60 Hz loop is still alive (jest.getTimerCount() also
// counts unrelated timers).
const FRAME_MS = 1000 / 60;

type AnyTimeout = (...args: any[]) => any;

describe('perf frame monitor vs background RPCs', () => {
  let clock = 1_700_000_000_000;
  let frames = 0;
  let nativeSetTimeout: AnyTimeout;

  beforeEach(() => {
    jest.useFakeTimers();
    nativeSetTimeout = globalThis.setTimeout as unknown as AnyTimeout;
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
    jest.spyOn(console, 'log').mockImplementation(() => {});
    (globalThis as any).setTimeout = ((fn: any, ms?: number, ...rest: any[]) => {
      if (ms === FRAME_MS) {
        frames++;
      }
      return nativeSetTimeout(fn, ms, ...rest);
    }) as AnyTimeout;
    perf._internal.stop();
    perf._internal.reset();
    frames = 0;
  });

  afterEach(() => {
    perf._internal.stop();
    (globalThis as any).setTimeout = nativeSetTimeout;
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  /** One second of app time, with a long poll answered every 25 s. */
  function idleWithPolls(seconds: number) {
    for (let s = 0; s < seconds; s++) {
      clock += 1000;
      jest.advanceTimersByTime(1000);
      if ((s + 1) % 25 === 0) {
        perf.sample('rpc PollRemote', 25_000);
      }
    }
  }

  it('the loop stops while only the remote long poll talks', () => {
    // Entering the profile: a real RPC, so the monitor starts.
    perf.sample('rpc GetCatalog', 120);
    expect(frames).toBe(1);

    // No key press for 92 s: the poll answers every 25 s.
    idleWithPolls(92);
    const scheduled = frames;
    idleWithPolls(5);

    expect(frames).toBe(scheduled);
  });

  it('the loop stops while the poll only fails (server down)', () => {
    perf.sample('rpc GetCatalog', 120);
    for (let s = 0; s < 120; s++) {
      clock += 1000;
      jest.advanceTimersByTime(1000);
      if ((s + 1) % 30 === 0) {
        perf.failure('rpc PollRemote');
      }
    }
    const scheduled = frames;
    for (let s = 0; s < 5; s++) {
      clock += 1000;
      jest.advanceTimersByTime(1000);
    }

    expect(frames).toBe(scheduled);
  });

  it('a state report from the background does not restart it either', () => {
    perf.sample('rpc GetCatalog', 120);
    // Past the idle window (SUMMARY_MS * 2): the monitor has stopped.
    idleWithPolls(60);
    perf.sample('rpc ReportRemoteState', 40);
    const scheduled = frames;
    idleWithPolls(10);

    expect(frames).toBe(scheduled);
  });

  // Control: real use keeps the monitor on.
  it('keeps running while the user presses keys', () => {
    perf.sample('rpc GetCatalog', 120);
    for (let s = 0; s < 60; s++) {
      clock += 1000;
      jest.advanceTimersByTime(1000);
      perf.activity();
    }
    const scheduled = frames;
    for (let s = 0; s < 3; s++) {
      clock += 1000;
      jest.advanceTimersByTime(1000);
    }

    expect(frames).toBeGreaterThan(scheduled);
  });
});