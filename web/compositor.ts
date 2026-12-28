// Animated's transforms and opacities, run by the browser's compositor: what
// the native driver does on Vega and Android. react-native-web has none: each
// frame of each animation was a React render, on the thread that also builds
// rows and answers keys, so whatever kept it busy (100-200 ms at a time on
// the 2018 Samsung) stopped every movement on screen.
//
// Animated's own values go on ticking in JS (cheap: nothing is drawn from
// them), and stay the truth for whoever reads them. A view's driver turns the
// animations its style depends on into keyframes, once, when one starts or
// stops, on the same clock.

type Leaf = any; // Animated.Value, with its private parts
type Node = any;
export interface AnimatedParts {
  opacity?: Node;
  /** The style's transform list, animated entries and plain ones. */
  transform?: Record<string, any>[];
}

export const isNode = (v: any): v is Node => !!v && typeof v === 'object' && typeof v.__getValue === 'function';

/** The Animated.Values a node is computed from. */
function leavesOf(n: Node, out: Leaf[]) {
  if (typeof n._value === 'number') {
    if (out.indexOf(n) < 0) {
      out.push(n);
    }
    return;
  }
  [n._parent, n._a, n._b].forEach(p => isNode(p) && leavesOf(p, out));
}

const num = (v: any) => (isNode(v) ? v.__getValue() : v);

/** The CSS of a transform list, at the values it has now. */
export function transformCss(list: Record<string, any>[]): string {
  return list
    .map(t => {
      const k = Object.keys(t)[0];
      const v = num(t[k]);
      return `${k}(${typeof v === 'number' && k.indexOf('translate') === 0 ? `${v}px` : v})`;
    })
    .join(' ');
}

function cssOf(p: AnimatedParts): {opacity?: number; transform?: string} {
  const out: {opacity?: number; transform?: string} = {};
  if (p.opacity !== undefined) {
    out.opacity = num(p.opacity);
  }
  if (p.transform) {
    out.transform = transformCss(p.transform);
  }
  return out;
}

/** Whether an animation is one whose whole course is known (a timing). */
const known = (a: any) => typeof a?._easing === 'function' && a._duration > 0 && a._startTime > 0;

/** Where a timing is at `t` (Date.now's clock). */
export function timingAt(a: any, t: number): number {
  const p = Math.max(0, Math.min(1, (t - a._startTime) / a._duration));
  return a._fromValue + a._easing(p) * (a._toValue - a._fromValue);
}

/**
 * The instants to put keyframes at, from now to the end of every animation:
 * close together where easings bend (either end), sparse on the way.
 */
export function sampleTimes(now: number, ends: {start: number; end: number}[]): number[] {
  const last = Math.max(...ends.map(e => e.end));
  const at = new Set<number>([now, last]);
  const add = (t: number) => t > now && t < last && at.add(t);
  ends.forEach(({start, end}) => {
    for (let t = 16; t <= 400; t += 16) {
      add(start + t);
      add(end - t);
    }
    add(start);
    add(end);
  });
  for (let t = now + 120; t < last; t += 120) {
    at.add(t);
  }
  return [...at].sort((a, b) => a - b);
}

/** Keyframes of `parts` over `live`'s timings, starting now. */
export function keyframes(parts: AnimatedParts, live: Leaf[], now: number): {frames: any[]; ms: number} {
  const ends = live.map(l => ({start: l._animation._startTime, end: l._animation._startTime + l._animation._duration}));
  const times = sampleTimes(now, ends);
  const ms = times[times.length - 1] - now;
  const kept = live.map(l => l._value);
  const frames = times.map(t => {
    live.forEach(l => (l._value = timingAt(l._animation, t)));
    return {...cssOf(parts), offset: ms > 0 ? (t - now) / ms : 1};
  });
  live.forEach((l, i) => (l._value = kept[i]));
  return {frames, ms};
}

const CAN = typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';
// How long after its end a finished run hands over to the plain style: the
// value's own last tick may come a frame later.
const HAND_OVER_MS = 100;

/** Moves one element as its style's animated parts say. */
export class Driver {
  private parts: AnimatedParts | null = null;
  private nodes: Node[] = [];
  private leaves: Leaf[] = [];
  // What the run goes by: each value's animation, or where it rests.
  private planned: any[] = [];
  private rest: number[] = [];
  private run: Animation | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private el: () => HTMLElement | null) {}

  // Called by Animated on every tick of a value below this one.
  update() {
    const now = this.leaves.map(l => l._animation);
    const same =
      now.length === this.planned.length &&
      now.every((a, i) => a === this.planned[i] && (a || this.leaves[i]._value === this.rest[i]));
    if (!same || !this.run) {
      this.plan(now);
    }
  }
  __getChildren() {
    return [];
  }

  set(parts: AnimatedParts) {
    const nodes: Node[] = [];
    if (isNode(parts.opacity)) {
      nodes.push(parts.opacity);
    }
    parts.transform?.forEach(t => Object.keys(t).forEach(k => isNode(t[k]) && nodes.push(t[k])));
    this.parts = parts;
    if (nodes.length === this.nodes.length && nodes.every((n, i) => n === this.nodes[i])) {
      return;
    }
    // The new ones first: a value left with no one below it stops.
    const old = this.nodes;
    nodes.forEach(n => n.__addChild(this));
    old.forEach(n => n.__removeChild(this));
    this.nodes = nodes;
    this.leaves = [];
    nodes.forEach(n => leavesOf(n, this.leaves));
    this.plan(this.leaves.map(l => l._animation));
  }

  drop() {
    this.clear();
    this.nodes.forEach(n => n.__removeChild(this));
    this.nodes = [];
    this.leaves = [];
    this.planned = [];
  }

  private clear() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.run) {
      this.run.onfinish = null;
      this.run.cancel();
      this.run = null;
    }
  }

  private write() {
    const el = this.el();
    if (!el || !this.parts) {
      return;
    }
    const css = cssOf(this.parts);
    if (css.opacity !== undefined) {
      el.style.opacity = String(css.opacity);
    }
    if (css.transform !== undefined) {
      el.style.transform = css.transform;
    }
  }

  private plan(anims: any[]) {
    this.planned = anims;
    this.rest = this.leaves.map(l => l._value);
    const el = this.el();
    const live = this.leaves.filter(l => l._animation);
    if (!el || !this.parts || !live.length || !CAN || !live.every(l => known(l._animation))) {
      this.write();
      this.clear();
      return;
    }
    const {frames, ms} = keyframes(this.parts, live, Date.now());
    if (ms <= 0) {
      this.write();
      this.clear();
      return;
    }
    const run = el.animate(frames, {duration: ms, fill: 'both'});
    // From now, not from whenever the browser next gets round to it.
    run.startTime = performance.now();
    this.clear();
    this.run = run;
    run.onfinish = () => {
      this.timer = setTimeout(() => {
        this.write();
        this.clear();
      }, HAND_OVER_MS);
    };
  }
}

/**
 * Animated.Value kept to the instant where it is stopped or started over: its
 * last tick can be a long frame ago, while the compositor went on.
 */
export function patchValue(Value: any) {
  const p = Value.prototype;
  const {stopAnimation, animate} = p;
  const sync = (v: Leaf) => {
    if (known(v._animation)) {
      v._value = timingAt(v._animation, Date.now());
    }
  };
  p.stopAnimation = function (cb?: (v: number) => void) {
    const was = this._animation;
    sync(this);
    stopAnimation.call(this, cb);
    if (was && !this._animation) {
      tell(this);
    }
  };
  p.animate = function (animation: any, cb: any) {
    sync(this);
    animate.call(this, animation, cb);
    tell(this);
  };
}

/** The drivers under a node look at it again. */
function tell(n: Node) {
  if (n instanceof Driver) {
    n.update();
  } else {
    n.__getChildren().slice().forEach(tell);
  }
}
