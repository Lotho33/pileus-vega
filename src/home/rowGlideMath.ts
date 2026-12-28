// The arithmetic of a row's held ←/→ glide (rowGlide.tsx).
//
// Positions are the strip's translateX: 0 at the start of the row,
// -stride·n with the n-th card first in view.

/** Card and gap of a row of posters, over the width of the screen. */
const POSTER_STRIDE = 276 / 1920;

/**
 * How often a held ←/→ steps in a row of cards `stride` px apart: about the
 * same speed whatever they are (a Top 10's slots are nearly twice a poster,
 * live cards are wide), but wide ones never crawl.
 */
export function holdStepMs(stride: number, screenW: number): number {
  return Math.round(Math.max(150, Math.min(320, (150 * stride) / (POSTER_STRIDE * screenW))));
}

/** What the release needs to pick where the row stops. */
export interface StopParams {
  stride: number;
  /** Cards in view. */
  fit: number;
  /** Cards kept beyond the focused one before the row slides. */
  margin: number;
  /** Cards in the row (plus the load-more card). */
  slots: number;
  /** The focused card. */
  focus: number;
  /** The stop is at least this many cards ahead of where the row is. */
  minAhead: number;
}

/**
 * The first card in view where a row gliding in `dir` stops, from position
 * `x`: the next card boundary at least `minAhead` cards on, moved so the
 * focused card stays in view.
 */
export function stopCard(x: number, dir: number, p: StopParams): number {
  const at = -x / p.stride;
  let f = dir > 0 ? Math.ceil(at + p.minAhead) : Math.floor(at - p.minAhead);
  if (p.focus > f + p.fit - 1 - p.margin) {
    f = p.focus - p.fit + 1 + p.margin;
  } else if (p.focus < f + p.margin) {
    f = p.focus - p.margin;
  }
  return Math.max(0, Math.min(f, p.slots - p.fit));
}

/** A held glide's shape: ease-in over `head` px, linear, ease-out over `tail` px. */
export interface HoldCurve {
  ms: number;
  dist: number;
  v: number;
  /** The speed it starts at (0: from rest). */
  v0: number;
  head: number;
  tHead: number;
  tLin: number;
  tail: number;
}

/**
 * A held glide of `dist` px at `v` px/ms. It speeds up from `v0` over its
 * first `head` px (a row starting from rest, or re-aimed while it was
 * slowing down) and eases out over its last `tail` px (a row held to its
 * end doesn't stop dead there). Constant acceleration from v0 to v over d px
 * takes 2·d/(v0+v).
 */
export function holdCurve(dist: number, v: number, tail: number, head = 0, v0 = v): HoldCurve {
  let hd = Math.max(0, head);
  let tl = Math.max(0, tail);
  if (hd + tl > dist) {
    const k = dist / (hd + tl);
    hd *= k;
    tl *= k;
  }
  const s0 = Math.max(0, Math.min(v, v0));
  const tHead = hd > 0 ? (2 * hd) / (s0 + v) : 0;
  const tLin = (dist - hd - tl) / v;
  return {ms: tHead + tLin + (2 * tl) / v, dist, v, v0: s0, head: hd, tHead, tLin, tail: tl};
}

/**
 * The way to go after one held step of `stride` px every `stepMs`, `dist` px
 * from there: at one speed, aiming a little further than the next step so a
 * late one finds it still moving; it brakes only if none comes.
 */
export function stepCurve(dist: number, stride: number, stepMs: number, moving: boolean): HoldCurve {
  const pace = stride / stepMs;
  const v = Math.max(pace * 0.3, Math.min(pace * 1.15, dist / (1.3 * stepMs)));
  return holdCurve(dist, v, stride * 0.3, moving ? 0 : stride * 0.15, moving ? v : 0);
}

/** The easing of a held glide: progress 0..1 → distance 0..1. */
export function holdProgress(x: number, c: HoldCurve): number {
  if (c.dist <= 0 || x >= 1) {
    return 1;
  }
  const t = x * c.ms;
  if (t < c.tHead) {
    return (c.v0 * t + ((c.v - c.v0) * t * t) / (2 * c.tHead)) / c.dist;
  }
  const tl = t - c.tHead;
  if (tl <= c.tLin) {
    return (c.head + c.v * tl) / c.dist;
  }
  if (c.tail <= 0) {
    return 1;
  }
  const u = Math.min(1, (tl - c.tLin) / ((2 * c.tail) / c.v));
  return (c.dist - c.tail + c.tail * (1 - (1 - u) * (1 - u))) / c.dist;
}

/** A held glide's speed (px/ms) `t` ms after it started. */
export function holdSpeed(c: HoldCurve, t: number): number {
  if (t < c.tHead) {
    return c.v0 + ((c.v - c.v0) * t) / c.tHead;
  }
  const tl = t - c.tHead;
  if (tl <= c.tLin) {
    return c.v;
  }
  const tTail = c.tail > 0 ? (2 * c.tail) / c.v : 0;
  return tTail > 0 ? Math.max(0, c.v * (1 - (tl - c.tLin) / tTail)) : 0;
}

/** Ease-out (quad) from speed v over `dist` px: 2·dist/v, within bounds. */
export function brakeMs(dist: number, v: number, minMs: number, maxMs: number): number {
  return Math.max(minMs, Math.min(maxMs, (2 * dist) / Math.max(v, 0.01)));
}

/** A release's stop: its length and its progress curve (0..1 → 0..1). */
export interface BrakePlan {
  ms: number;
  progress: (x: number) => number;
}

/**
 * The stop after a held ←/→: never faster than the row was moving. A plain
 * ease-out over `dist` px starts at 2·dist/ms; when the stop card is far
 * (the row trailing the focus) and the length is capped at `maxMs`, that
 * was faster than the glide — the row lurched forward on release, then
 * braked. Then it goes on at `v` for a while and brakes over the rest,
 * taking a little longer if it must (at most 1.25·dist/v).
 */
export function brakePlan(dist: number, v: number, minMs: number, maxMs: number): BrakePlan {
  const speed = Math.max(v, 0.01);
  const quad = (x: number) => 1 - (1 - x) * (1 - x);
  if (dist <= 0) {
    return {ms: minMs, progress: quad};
  }
  const natural = (2 * dist) / speed;
  if (natural <= maxMs) {
    return {ms: Math.max(minMs, natural), progress: quad};
  }
  const ms = Math.min(natural, Math.max(maxMs, (1.25 * dist) / speed));
  // Cruise at v for t1, then a constant brake to 0 over the rest.
  const t1 = Math.max(0, natural - ms);
  const tb = ms - t1;
  return {
    ms,
    progress: x => {
      const t = x * ms;
      if (t <= t1) {
        return (speed * t) / dist;
      }
      const u = t - t1;
      return Math.min(1, (speed * t1 + speed * u - (speed * u * u) / (2 * tb)) / dist);
    },
  };
}

/**
 * Held, the row runs on its own; it's re-paced only when it drifts from
 * where the focus wants it: the new speed, or 0 to leave it alone.
 */
export function repace(
  x: number,
  want: number,
  dir: number,
  stride: number,
  v: number,
  behindMax: number,
  aheadMax: number,
): number {
  // + = the row is ahead of the focus.
  const ahead = (want - x) * dir;
  if (ahead > -behindMax * stride && ahead < aheadMax * stride) {
    return 0;
  }
  return v * Math.max(0.6, Math.min(1.5, 1 - ahead / (2 * stride)));
}
