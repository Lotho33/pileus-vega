// Regression: AvplayEngine.open() had no deadline on three awaits — the
// master playlist's fetch, AVPlay's prepareAsync and the first seekTo. A
// server that accepts the connection and never answers (unstable TV Wi-Fi, a
// stuck mycelium proxy, a slow CDN node) left open() pending for ever: the
// screen stays on the opening spinner, and engine.web's Shaka fallback never
// runs, because it only reacts to a *reject*. AVPlay that never calls back
// prepareAsync hung the same way.

import {AvplayEngine} from '../web/avplay';

const URL = 'https://cdn.example/media/master.m3u8';
const PLAYLIST = '#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080\n1080.m3u8\n#EXT-X-ENDLIST\n';

type Av = {calls: string[]} & Record<string, unknown>;

/** The AVPlay surface open() touches, with the calls it received. */
function fakeAv(over: Record<string, unknown> = {}): Av {
  const calls: string[] = [];
  return {
    calls,
    open: (u: unknown) => {
      calls.push(`open ${String(u)}`);
    },
    close: () => {
      calls.push('close');
    },
    stop: () => {
      calls.push('stop');
    },
    getState: () => 'NONE',
    setStreamingProperty: () => {},
    setBufferingParam: () => {},
    setListener: () => {},
    setSilentSubtitle: () => {},
    setSpeed: () => {},
    seekTo: (_ms: unknown, ok: () => void) => ok(),
    prepareAsync: (ok: () => void) => ok(),
    ...over,
  };
}

/** Promises the microtask queue of a fake-timer test needs. */
async function drain() {
  for (let i = 0; i < 50; i++) {
    await Promise.resolve();
  }
}

function setAv(av: Av) {
  ((globalThis as any).window.webapis ??= {}).avplay = av;
}

/** Starts open() and records whether, and how, it ever settled. */
function runOpen(engine: AvplayEngine) {
  const out = {settled: ''};
  engine.open(URL, {startAt: 90}).then(
    () => {
      out.settled = 'resolved';
    },
    e => {
      out.settled = `rejected: ${e instanceof Error ? e.message : String(e)}`;
    },
  );
  return out;
}

let realFetch: typeof fetch;

beforeEach(() => {
  jest.useFakeTimers();
  realFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({ok: true, text: async () => PLAYLIST})) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  delete (globalThis as any).window.webapis?.avplay;
  jest.useRealTimers();
});

it('open() gives up on a playlist fetch that never answers', async () => {
  const av = fakeAv();
  setAv(av);
  // The connection is accepted, the answer never comes: a stuck proxy, a slow
  // CDN node, a Wi-Fi that dropped without a FIN.
  globalThis.fetch = (() => new Promise(() => {})) as unknown as typeof fetch;

  const out = runOpen(new AvplayEngine());
  await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
  await drain();

  expect(out.settled).not.toBe('');
  // The open phase went on to AVPlay instead of stopping at the fetch.
  expect(av.calls).toContain(`open ${URL}`);
});

it('open() rejects when AVPlay never calls back prepareAsync', async () => {
  const av = fakeAv({prepareAsync: () => {}});
  setAv(av);

  const out = runOpen(new AvplayEngine());
  await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
  await drain();

  // A reject is what engine.web.ts needs to fall back to Shaka.
  expect(out.settled.startsWith('rejected')).toBe(true);
  expect(av.calls).toContain(`open ${URL}`);
});

it('open() does not wait forever for a seekTo that never calls back', async () => {
  const av = fakeAv({seekTo: () => {}});
  setAv(av);

  const out = runOpen(new AvplayEngine());
  await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
  await drain();

  // The picture is prepared: a lost seek callback must not cost the open.
  expect(out.settled).toBe('resolved');
});
