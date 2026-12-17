// The real CDN speed, measured by mycelium (contract "Real upstream speed",
// mycelium-core docs/pileus-contract.md). Port of pileus-player's
// lib/features/player/upstream_speed.dart.
//
// The proxy's pre-buffer and warm cache answer the player from the LAN, so
// the player's own bandwidth meter climbs to the top variant and, on a slow
// CDN node, buffers after every seek. mycelium times its own upstream fetches
// and tells the tallest variant they carry:
//   GET /proxy/upstream?uid=<session> → {"kbps": N, "max_height": H}
// max_height 0 = no measure yet (no cap). 404 (an older server, or a session
// it doesn't know) → polling stops for this stream, playback as before.
//
// No URL/AbortController: neither is complete on Hermes, nor on a 2018
// Tizen's browser (Chromium 56).

/** `/proxy/upstream?uid=…` next to a stream's `/proxy/…` path, or null. */
export function upstreamEndpoint(url: string): string | null {
  const m = /^(https?:\/\/[^/?#]+)([^?#]*)\?([^#]*)/i.exec(url);
  if (!m) {
    return null;
  }
  const path = m[2];
  const i = path.indexOf('/proxy/');
  if (i < 0) {
    return null;
  }
  const uid = m[3]
    .split('&')
    .map(p => p.split('='))
    .find(([k]) => k === 'uid')?.[1];
  if (!uid) {
    return null;
  }
  return `${m[1]}${path.slice(0, i)}/proxy/upstream?uid=${uid}`;
}

const TIMEOUT_MS = 4000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      v => {
        clearTimeout(t);
        resolve(v);
      },
      e => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

export type FetchLike = (url: string) => Promise<{status: number; json(): Promise<any>}>;

/**
 * Polled every `intervalMs` while `active()` says so (playing, automatic
 * quality), and right away on poke() (after a seek). `onMaxHeight` gets
 * every answer (0 = no cap); engines dedupe.
 */
export class UpstreamSpeedMonitor {
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight = false;
  private pokeQueued = false;
  private stopped = false;
  private last = -1;

  constructor(
    readonly endpoint: string,
    private readonly onMaxHeight: (maxHeight: number) => void,
    private readonly active: () => boolean,
    private readonly intervalMs = 5000,
    private readonly fetchFn: FetchLike = (u: string) => fetch(u) as any,
  ) {}

  /** The monitor for a stream URL; null off a mycelium proxy session. */
  static forStream(
    url: string,
    onMaxHeight: (maxHeight: number) => void,
    active: () => boolean,
    intervalMs?: number,
    fetchFn?: FetchLike,
  ): UpstreamSpeedMonitor | null {
    const endpoint = upstreamEndpoint(url);
    return endpoint ? new UpstreamSpeedMonitor(endpoint, onMaxHeight, active, intervalMs, fetchFn) : null;
  }

  start() {
    if (this.stopped || this.timer) {
      return;
    }
    this.timer = setInterval(() => this.poll(false), this.intervalMs);
  }

  /** Poll now (after a seek): the cap must follow before the next segments. */
  poke() {
    if (this.stopped) {
      return;
    }
    if (this.inFlight) {
      this.pokeQueued = true;
      return;
    }
    this.poll(true);
  }

  /**
   * One answer before playback starts, at most `ms` late: the pre-buffer is
   * metered too, so it can set the variant playback opens on. 0 when there's
   * none (yet).
   */
  async first(ms: number): Promise<number> {
    if (this.stopped) {
      return 0;
    }
    try {
      return await withTimeout(this.fetchCap(), ms);
    } catch {
      return 0;
    }
  }

  stop() {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** max_height (≥ 0), or -1 when the server gave nothing usable. */
  private async fetchCap(): Promise<number> {
    const res = await withTimeout(this.fetchFn(this.endpoint), TIMEOUT_MS);
    if (res.status >= 400 && res.status < 500) {
      // Older server, or a session it doesn't know: as before, quietly.
      console.log(`[pileus/perf] upstream: HTTP ${res.status}, not polling this stream`);
      this.stop();
      return -1;
    }
    if (res.status !== 200) {
      return -1;
    }
    const j = await res.json();
    const h = Math.max(0, Math.round(Number(j?.max_height) || 0));
    if (h !== this.last) {
      this.last = h;
      console.log(`[pileus/perf] upstream: ${j?.kbps} kbps -> max ${h}p`);
    }
    return h;
  }

  private async poll(force: boolean) {
    if (this.stopped || this.inFlight || (!force && !this.active())) {
      return;
    }
    this.inFlight = true;
    try {
      const h = await this.fetchCap();
      if (h >= 0 && !this.stopped) {
        this.onMaxHeight(h);
      }
    } catch {
      // Network hiccup or bad JSON: next poll.
    } finally {
      this.inFlight = false;
      if (this.pokeQueued && !this.stopped) {
        this.pokeQueued = false;
        this.poll(true);
      }
    }
  }
}

/** The tighter of two height caps; 0 = no cap. */
export function combineCaps(a: number, b: number): number {
  if (a > 0 && b > 0) {
    return Math.min(a, b);
  }
  return a > 0 ? a : b > 0 ? b : 0;
}
