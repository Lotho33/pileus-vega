// A VOD node that never answers held the player in "risoluzione…" for the
// whole ladder: 4 × 90 s + 17 s of backoff ≈ 6.5 min (src/player/session.ts).
// A timeout means the node is dead, not that a retry will help, so the VOD
// resolve must give up in under two minutes too.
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

describe('vod resolve wait', () => {
  let calls: Array<{opts?: {timeoutMs?: number}}>;
  let finished = false;

  beforeEach(() => {
    jest.useFakeTimers();
    calls = [];
    finished = false;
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

  test('a VOD node that never answers frees the player within two minutes', async () => {
    const req = emptyRequest({pluginId: 'p', streamId: 'node1#ita', startAt: 60});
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
    expect(err).toBeInstanceOf(GrpcError);
    // 4 × 93 s + 17 s ≈ 389 s: the user watches "Nuovo tentativo n di 3…" for
    // six and a half minutes on a node that is never coming back.
    expect(steps * STEP_MS).toBeLessThan(120000);
    expect(calls.length).toBeLessThanOrEqual(2);
  });

  test('the VOD resolve passes a deadline instead of the 90 s default', async () => {
    const req = emptyRequest({pluginId: 'p', streamId: 'node1#ita'});
    const done = resolveWithRetry(req, {isCancelled: () => false})
      .catch(() => {})
      .then(() => {
        finished = true;
      });
    let steps = 0;
    // Walk the whole ladder: after the fix it ends after two 30 s hangs.
    while (!finished && steps < MAX_STEPS) {
      jest.advanceTimersByTime(STEP_MS);
      await flush();
      steps += 1;
    }
    await done;
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(c.opts?.timeoutMs).toBeGreaterThan(0);
      expect(c.opts?.timeoutMs).toBeLessThanOrEqual(30000);
    }
  });
});
