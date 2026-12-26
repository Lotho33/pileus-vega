// A live node that never answers must not freeze the screen for the whole
// retry ladder: PlayerScreen only calls the failover once resolveWithRetry
// has rejected (src/player/PlayerScreen.tsx, the resolve catch).
import {mycelium} from '../src/core/api';
import {GrpcError, GrpcStatus} from '../src/core/grpcWeb';
import {emptyRequest, resolveWithRetry} from '../src/player/session';

/** What a real ResolveStream costs on a node that is down (core/api.ts). */
const HANG_MS = 90000;
const STEP_MS = 5000;
const MAX_STEPS = 200;
/** Captured at load, before the fake clock: the driver loop needs a real tick. */
const realSetTimeout = globalThis.setTimeout;
const flush = () => new Promise<void>(res => realSetTimeout(res, 0));

describe('live resolve wait', () => {
  let calls: Array<{opts?: {timeoutMs?: number}}>;

  beforeEach(() => {
    jest.useFakeTimers();
    calls = [];
    jest.spyOn(mycelium, 'resolveStream').mockImplementation(async (_req, opts) => {
      calls.push({opts});
      // The transport hangs until its own deadline, as core/grpcWeb.ts does.
      await new Promise(res => setTimeout(() => res(undefined), opts?.timeoutMs ?? HANG_MS));
      throw new GrpcError(GrpcStatus.DEADLINE_EXCEEDED, 'Timeout');
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  /** Drives resolveWithRetry on the fake clock; ms it took, in 5 s steps. */
  const run = async (over: {isLive: boolean}) => {
    const req = emptyRequest({pluginId: 'p', streamId: 'node1#ita', ...over});
    let err: unknown;
    let settled = false;
    const done = resolveWithRetry(req, {isCancelled: () => false})
      .then(
        () => {},
        e => {
          err = e;
        },
      )
      .then(() => {
        settled = true;
      });
    let steps = 0;
    while (!settled && steps < MAX_STEPS) {
      jest.advanceTimersByTime(STEP_MS);
      await flush();
      steps += 1;
    }
    await done;
    return {err, elapsed: steps * STEP_MS};
  };

  test('a live node that never answers frees the player within a minute', async () => {
    const {err, elapsed} = await run({isLive: true});
    expect(err).toBeInstanceOf(GrpcError);
    // The ladder is 4 × 90 s + 17 s of backoff ≈ 6.5 min: by then the live
    // broadcast is over. Failover needs the rejection sooner.
    expect(elapsed).toBeLessThan(60000);
    expect(calls.length).toBeLessThanOrEqual(2);
  });

  test('the live resolve uses the short deadline, not the 90 s one', async () => {
    await run({isLive: true});
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(c.opts?.timeoutMs).toBeGreaterThan(0);
      expect(c.opts?.timeoutMs).toBeLessThanOrEqual(20000);
    }
  });

  test('a VOD resolve keeps its 90 s, then one short last try', async () => {
    // See test/vodResolveWait.fix.test.ts: the ladder used to hold the screen
    // for 4 × 90 s + 17 s ≈ 6.5 min on a node that never answers.
    const {elapsed} = await run({isLive: false});
    expect(calls.map(c => c.opts?.timeoutMs)).toEqual([undefined, 30000]);
    expect(elapsed).toBeLessThanOrEqual(130000);
  });
});
