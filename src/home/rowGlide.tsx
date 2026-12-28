// A row's sideways motion (Vega and the Samsung web build): React Native's
// Animated with the native driver, measured frame by frame on the Fire TV.
//
// Tried and dropped on Vega: Reanimated (no direct path to the native view
// there — every frame re-commits the whole view tree, and rows lagged) and a
// native ScrollView (scrollTo animates a single press well, but a new one
// while the last still runs jumps straight to the target: a held key moved
// in jumps).
//
// While a key is held the row runs ONE linear glide towards its end at the
// steps' pace (restarting an animation at every step jerked it back now and
// then: Vega redraws a cut-short animation where it stopped). On release a
// brake on its own value eases it to a card boundary at the glide's speed;
// `fix` then takes away the error of JS's idea of where the glide was.

import React, {useRef, useState} from 'react';
import {Animated, Easing, Platform, StyleSheet, type StyleProp, type ViewStyle} from 'react-native';
import {
  brakePlan,
  holdCurve,
  holdProgress,
  holdSpeed,
  repace,
  stopCard,
  type HoldCurve,
  type StopParams,
} from './rowGlideMath';

export type {StopParams} from './rowGlideMath';

export interface GlideTuning {
  behindMax: number;
  aheadMax: number;
  endEase: number;
  /** A held glide starting from rest speeds up over this many px. */
  startEase: number;
  stopMinMs: number;
  stopMaxMs: number;
}

/**
 * A frame on the Fire TV. A native animation draws its first frame at
 * progress 0: started from a moving row, that frame repeated the last one
 * (measured: a still frame at every release and every re-aimed glide). The
 * new motion starts one frame on instead.
 */
const FRAME_MS = 1000 / 60;

export interface RowGlide {
  slide(x: number, ms: number, onDone: () => void): void;
  jump(x: number): void;
  hold(dir: number, end: number, v: number, want: number, stride: number, onEnd: () => void): void;
  /** onStop: the first card in view where it stops, and in how many ms. */
  release(p: StopParams, onStop: (f: number, ms: number) => void, onDone: () => void): boolean;
}

interface Internals {
  pos: Animated.Value;
  /** brake + fix: the inner view's translation. */
  inner: Animated.AnimatedAddition<number>;
}

export function useRowGlide(t: GlideTuning): RowGlide & Internals {
  const tuning = useRef(t);
  tuning.current = t;
  const [api] = useState<RowGlide & Internals>(() => {
    // The row is at pos + brakeVal + fixVal.
    const pos = new Animated.Value(0);
    const brake = new Animated.Value(0);
    // The release brakes towards a target computed from where JS thinks the
    // row is — a few frames behind the screen (the native side reports in
    // bursts): measured on the Fire TV it ended 32 px off the card. When the
    // native side confirms where the held glide really stopped, `fix` takes
    // the difference away during the brake, blended into its ease-out.
    const fix = new Animated.Value(0);
    const inner = Animated.add(brake, fix);
    let brakeVal = 0;
    let braking: number | null = null;
    let fixVal = 0;
    let fixing: number | null = null;
    const off = () => brakeVal + fixVal;
    // The animation on `pos`: where it is now, without asking.
    let g: {
      from: number;
      to: number;
      t0: number;
      ms: number;
      v: number;
      dir: number;
      held: boolean;
      c?: HoldCurve;
    } | null = null;
    let seen: {value: number; t: number} | null = null;
    let listener: string | null = null;
    const listen = (on: boolean) => {
      if (on && listener === null) {
        listener = pos.addListener(({value}) => {
          seen = {value, t: Date.now()};
        });
      } else if (!on && listener !== null) {
        pos.removeListener(listener);
        listener = null;
        seen = null;
      }
    };
    const posNow = (): number => {
      if (!g) {
        // At rest: where the last animation ended.
        return seen?.value ?? (pos as unknown as {_value: number})._value;
      }
      const now = Date.now();
      if (g.held && g.c && seen && now - seen.t < 100) {
        const xx = seen.value + Math.sign(g.v) * holdSpeed(g.c, now - g.t0) * (now - seen.t);
        return g.to < g.from ? Math.max(g.to, xx) : Math.min(g.to, xx);
      }
      const k = Math.min(1, (now - g.t0) / g.ms);
      if (g.held && g.c) {
        return g.from + (g.to - g.from) * holdProgress(k, g.c);
      }
      // A slide (ease-out cubic), cut short by a held key.
      return g.from + (g.to - g.from) * (1 - (1 - k) * (1 - k) * (1 - k));
    };
    const settleBrake = () => {
      if (braking === null && fixing === null) {
        return;
      }
      if (braking === null) {
        fix.stopAnimation();
        fix.setValue(fixVal);
        fixing = null;
        return;
      }
      brake.stopAnimation();
      brake.setValue(braking);
      brakeVal = braking;
      braking = null;
      if (fixing !== null) {
        fix.stopAnimation();
        fix.setValue(fixing);
        fixing = null;
      }
    };
    return {
      pos,
      inner,
      slide(to, ms, onDone) {
        settleBrake();
        listen(false);
        const from = posNow();
        pos.stopAnimation();
        g = {from, to: to - off(), t0: Date.now(), ms, v: 0, dir: 0, held: false};
        Animated.timing(pos, {
          toValue: to - off(),
          duration: ms,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }).start(({finished}) => {
          if (finished) {
            g = null;
            onDone();
          }
        });
      },
      jump(to) {
        settleBrake();
        listen(false);
        g = null;
        pos.stopAnimation();
        pos.setValue(to - off());
      },
      hold(dir, end, v, want, stride, onEnd) {
        const {behindMax, aheadMax, endEase, startEase} = tuning.current;
        settleBrake();
        const cur = posNow() + off();
        const toP = end - off();
        let speed = v;
        // How fast the row moves now: 0 from rest, less than full speed in
        // its start or while easing into the end.
        let now0 = 0;
        if (g && g.held && g.dir === dir) {
          const el = Date.now() - g.t0;
          now0 = g.c ? holdSpeed(g.c, el) : Math.abs(g.v);
          // Speeding up from rest it trails the focus by half its ramp more
          // than at speed: that's not drift (re-pacing it there ran the
          // whole hold 1.5× too fast).
          const ramp = g.c && g.c.head > 0 ? g.c.head / 2 / stride : 0;
          const nv =
            g.c && el < g.c.tHead ? 0 : repace(cur, want, dir, stride, Math.abs(g.v), behindMax + ramp, aheadMax);
          // The row grew (a page came in) under a glide easing into the old
          // end: aim it at the new one, at the speed it has.
          const grown = Math.abs(toP - g.to) >= 1;
          if (nv === 0 && !grown) {
            return;
          }
          speed = nv || Math.abs(g.v);
        }
        const from = cur - off();
        // Already moving: one frame's travel goes on `fix` (see FRAME_MS).
        const lead = Math.sign(end - cur) * Math.min(Math.abs(end - cur), now0 * FRAME_MS);
        if (lead !== 0) {
          fixVal += lead;
          fix.setValue(fixVal);
        }
        const dist = Math.abs(end - cur - lead);
        pos.stopAnimation();
        if (dist < 1) {
          g = null;
          return;
        }
        // From rest (or nearly), it speeds up instead of starting at full
        // speed: the first held step, and the steps after a page that kept
        // the row waiting at its end.
        const k = holdCurve(dist, speed, endEase, now0 < speed * 0.95 ? startEase : 0, now0);
        const toP2 = end - off();
        g = {from, to: toP2, t0: Date.now(), ms: k.ms, v: Math.sign(toP - from) * speed, dir, held: true, c: k};
        listen(true);
        Animated.timing(pos, {
          toValue: toP2,
          duration: k.ms,
          easing: p => holdProgress(p, k),
          useNativeDriver: true,
        }).start(({finished}) => {
          if (finished) {
            g = null;
            onEnd();
          }
        });
      },
      release(p, onStop, onDone) {
        const h = g;
        if (!h || !h.held) {
          listen(false);
          if (h === null && listener !== null) {
            // Ran to the row's end and stopped there.
            const at = posNow() + off();
            listen(false);
            onStop(Math.max(0, Math.min(Math.round(-at / p.stride), p.slots - p.fit)), 0);
            onDone();
            return true;
          }
          return false;
        }
        const at = posNow();
        listen(false);
        const cur = at + off();
        const f = stopCard(cur, h.dir, p);
        const to = -p.stride * f;
        const {stopMinMs, stopMaxMs} = tuning.current;
        // At the speed it has now (less than the glide's while it was still
        // speeding up).
        const vNow = h.c ? holdSpeed(h.c, Date.now() - h.t0) : Math.abs(h.v);
        // The brake's first frame already one frame on (FRAME_MS).
        const lead = Math.sign(to - cur) * Math.min(Math.abs(to - cur), vNow * FRAME_MS);
        const plan = brakePlan(Math.abs(to - cur - lead), vNow, stopMinMs, stopMaxMs);
        const ms = plan.ms;
        onStop(f, ms);
        g = {from: at, to: at, t0: Date.now(), ms: 1, v: 0, dir: 0, held: false};
        const target = to - at - fixVal;
        braking = target;
        if (lead !== 0) {
          brake.setValue(brakeVal + lead);
        }
        Animated.timing(brake, {
          toValue: target,
          duration: ms,
          easing: plan.progress,
          useNativeDriver: true,
        }).start(({finished}) => {
          if (!finished || braking !== target) {
            return;
          }
          braking = null;
          brakeVal = target;
          g = null;
          onDone();
        });
        // `pos` stops where it is; the brake covers the rest on its own value.
        const t0 = Date.now();
        pos.stopAnimation(real => {
          const err = real - at;
          if (Math.abs(err) < 1 || braking !== target) {
            return;
          }
          fixVal -= err;
          fixing = fixVal;
          const goal = fixVal;
          Animated.timing(fix, {
            toValue: goal,
            duration: Math.max(90, ms - (Date.now() - t0)),
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }).start(({finished}) => {
            if (finished && fixing === goal) {
              fixing = null;
            }
          });
        });
        return true;
      },
    };
  });
  return api;
}

/** Samsung/LG: without a layer of its own a strip that moves had the whole
 *  screen painted again at each frame (100-190 ms at worst, 50-80 with). */
const OWN_LAYER = Platform.OS === 'web' ? ({willChange: 'transform'} as ViewStyle) : null;

export function RowStrip({
  glide,
  vertical,
  style,
  children,
}: {
  glide: RowGlide;
  /** Up and down instead (the rows and songs of the music pages). */
  vertical?: boolean;
  style: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const {pos, inner} = glide as RowGlide & Internals;
  const by = (v: Animated.Value | Animated.AnimatedAddition<number>) => (vertical ? {translateY: v} : {translateX: v});
  return (
    <Animated.View collapsable={false} style={[style, {transform: [by(pos)]}]}>
      <Animated.View collapsable={false} style={[StyleSheet.absoluteFill, OWN_LAYER, {transform: [by(inner)]}]}>
        {children}
      </Animated.View>
    </Animated.View>
  );
}
