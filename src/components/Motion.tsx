// The app's small motions, all on the native driver: the focus scale eased
// in and out instead of snapping, panels and pages that come in with a short
// fade and slide, pages that fade out before they go. Hardware modesto
// (core/lowPower) keeps everything instant, as before; each motion can be
// switched off by name (core/motion).

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Animated, Easing, StyleProp, ViewStyle} from 'react-native';
import {useLowPower} from '../core/lowPower';
import {MotionFeature, motionOn} from '../core/motion';

/** Focus in/out (Android TV's own focus zoom is about this long). */
export const FOCUS_MS = 150;
/** Panels and pages coming in. */
export const ENTER_MS = 220;
/** Pages going away: quicker than coming in, so Back never feels slow. */
export const EXIT_MS = 160;

const out = Easing.out(Easing.cubic);

/**
 * 1 → `to` while `on`, eased. Put it in a transform with {scale: v}. Under
 * Hardware modesto it just jumps (callers drop the scale there anyway).
 */
export function useFocusScale(on: boolean, to: number, feature: MotionFeature = 'focusZoom'): Animated.Value {
  const light = useLowPower();
  // Hardware modesto: no focus zoom at all (as for the cards), not even an
  // instant one — a row jumping 4% bigger still read as an animation.
  const v = useRef(new Animated.Value(on && !light ? to : 1)).current;
  useEffect(() => {
    const target = on && !light ? to : 1;
    if (light || !motionOn(feature)) {
      v.setValue(target);
      return;
    }
    const a = Animated.timing(v, {toValue: target, duration: FOCUS_MS, easing: out, useNativeDriver: true});
    a.start();
    return () => a.stop();
  }, [on, to, light, v, feature]);
  return v;
}

/**
 * Fades its children in on mount, from `dx`/`dy` away and a touch smaller
 * when `scaleFrom` is set. Starts at 0.01, not 0: a view at opacity 0
 * isn't reliably focusable on Vega, and what comes in takes the focus.
 */
export function FadeIn({
  children,
  dx = 0,
  dy = 0,
  scaleFrom = 1,
  duration = ENTER_MS,
  style,
  pointerEvents,
  feature,
}: {
  feature: MotionFeature;
  children: React.ReactNode;
  dx?: number;
  dy?: number;
  scaleFrom?: number;
  duration?: number;
  style?: StyleProp<ViewStyle>;
  pointerEvents?: 'box-none' | 'none' | 'box-only' | 'auto';
}) {
  const t = useRef(new Animated.Value(!motionOn(feature) ? 1 : 0)).current;
  useEffect(() => {
    if (!motionOn(feature)) {
      return;
    }
    Animated.timing(t, {toValue: 1, duration, easing: out, useNativeDriver: true}).start();
  }, [t, duration, feature]);
  const transform = [
    ...(dx ? [{translateX: t.interpolate({inputRange: [0, 1], outputRange: [dx, 0]})}] : []),
    ...(dy ? [{translateY: t.interpolate({inputRange: [0, 1], outputRange: [dy, 0]})}] : []),
    ...(scaleFrom !== 1 ? [{scale: t.interpolate({inputRange: [0, 1], outputRange: [scaleFrom, 1]})}] : []),
  ];
  const opacity = t.interpolate({inputRange: [0, 1], outputRange: [0.01, 1]});
  return (
    <Animated.View collapsable={false} pointerEvents={pointerEvents} style={[style, {opacity, transform}]}>
      {children}
    </Animated.View>
  );
}

/**
 * `on`, held true for `ms` after it turns false: what's closing stays
 * mounted long enough to animate out. Under Hardware modesto, no hold.
 */
export function useLinger(on: boolean, feature: MotionFeature, ms = EXIT_MS): boolean {
  const [held, setHeld] = useState(on);
  useEffect(() => {
    if (on || !motionOn(feature)) {
      setHeld(on);
      return;
    }
    const t = setTimeout(() => setHeld(false), ms);
    return () => clearTimeout(t);
  }, [on, ms, feature]);
  return on || held;
}

/**
 * 0 → 1 on mount and back to 0 when `out` turns true (for a view kept by
 * useLinger). Interpolate it for opacity and a slide.
 */
export function useInOut(leaving: boolean, feature: MotionFeature, inMs = ENTER_MS, outMs = EXIT_MS): Animated.Value {
  // inMs 0: already in (no entrance).
  const t = useRef(new Animated.Value(!motionOn(feature) || inMs === 0 ? 1 : 0)).current;
  // A listener makes the native driver report the value each frame while it
  // runs: a re-render of the panel mid-slide (focus landing in it, the
  // screen behind changing) is then drawn where the slide is, not where JS
  // last knew it — on Vega that was a jump back to the start for a frame.
  useEffect(() => {
    const id = t.addListener(() => {});
    return () => t.removeListener(id);
  }, [t]);
  useEffect(() => {
    if (!motionOn(feature) || (!leaving && inMs === 0)) {
      t.setValue(leaving ? 0 : 1);
      return;
    }
    const a = Animated.timing(t, {
      toValue: leaving ? 0 : 1,
      duration: leaving ? outMs : inMs,
      // Out decelerating too: an ease-in exit sits still for its first
      // frames and then whips away, which read as slow and abrupt at once.
      easing: out,
      useNativeDriver: true,
    });
    a.start();
    return () => a.stop();
  }, [leaving, inMs, outMs, t, feature]);
  return t;
}

/**
 * A page that comes in and goes out through a curtain: a plain view in the
 * page colour over it, fading away on mount and back in before the page
 * closes (`close(onClose)` instead of `onClose()`); `dip()` for a change of
 * page inside it. Only that empty view's opacity animates — fading the page
 * itself made Vega compose the whole screen off-screen, and it flickered.
 */
export function useCurtain(
  feature: MotionFeature,
  color: string,
): {curtain: React.ReactElement; close: (done: () => void) => void; dip: () => void} {
  const on = motionOn(feature);
  const v = useRef(new Animated.Value(on ? 1 : 0)).current;
  const closing = useRef(false);
  useEffect(() => {
    if (!motionOn(feature)) {
      return;
    }
    Animated.timing(v, {toValue: 0, duration: CURTAIN_IN_MS, easing: out, useNativeDriver: true}).start();
  }, [v, feature]);
  const close = useCallback(
    (done: () => void) => {
      if (closing.current) {
        return;
      }
      closing.current = true;
      if (!motionOn(feature)) {
        done();
        return;
      }
      v.stopAnimation();
      Animated.timing(v, {
        toValue: 1,
        duration: CURTAIN_OUT_MS,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }).start(() => done());
    },
    [v, feature],
  );
  const dip = useCallback(() => {
    if (!motionOn(feature)) {
      return;
    }
    v.stopAnimation();
    v.setValue(0.85);
    Animated.timing(v, {toValue: 0, duration: CURTAIN_IN_MS, easing: out, useNativeDriver: true}).start();
  }, [v, feature]);
  const curtain = (
    <Animated.View
      collapsable={false}
      pointerEvents="none"
      style={{position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, backgroundColor: color, opacity: v}}
    />
  );
  return {curtain, close, dip};
}
export const CURTAIN_IN_MS = 240;
export const CURTAIN_OUT_MS = 170;

/**
 * A control's focused look on a layer of its own that fades in and out
 * with the focus, instead of the background and border snapping. Give it
 * the focused style (background, border, radius); it fills its parent,
 * inset by `inset` (the parent's own transparent border). Put it first
 * among the children, so the label draws over it.
 */
export function FocusTint({on, style, inset = 0}: {on: boolean; style: StyleProp<ViewStyle>; inset?: number}) {
  const v = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => {
    const to = on ? 1 : 0;
    if (!motionOn('focusTint')) {
      v.setValue(to);
      return;
    }
    const a = Animated.timing(v, {toValue: to, duration: FOCUS_MS + 40, useNativeDriver: true});
    a.start();
    return () => a.stop();
  }, [on, v]);
  return (
    <Animated.View
      collapsable={false}
      pointerEvents="none"
      style={[{position: 'absolute', left: -inset, right: -inset, top: -inset, bottom: -inset}, style, {opacity: v}]}
    />
  );
}

/** Popups in and out. */
export const POPUP_IN_MS = 200;
export const POPUP_OUT_MS = 150;

/**
 * Fades a popup in when it appears and out when it goes: write
 * `<Presence>{open ? <Popup … /> : null}</Presence>`. When the child turns
 * null the last one stays on screen (pointer-events off) for the fade, then
 * goes. Switch: 'popups'.
 */
export function Presence({
  children,
  feature = 'popups',
}: {
  children: React.ReactElement | null | false | undefined;
  feature?: MotionFeature;
}) {
  const live = !!children;
  const last = useRef<React.ReactElement | null>(null);
  if (children) {
    last.current = children;
  }
  const [mounted, setMounted] = useState(live);
  if (live && !mounted) {
    setMounted(true);
  }
  const v = useRef(new Animated.Value(live && motionOn(feature) ? 0 : 1)).current;
  useEffect(() => {
    if (!motionOn(feature)) {
      v.setValue(live ? 1 : 0);
      if (!live) {
        setMounted(false);
      }
      return;
    }
    if (live) {
      v.stopAnimation();
      const a = Animated.timing(v, {toValue: 1, duration: POPUP_IN_MS, easing: out, useNativeDriver: true});
      a.start();
      return () => a.stop();
    }
    const a = Animated.timing(v, {
      toValue: 0,
      duration: POPUP_OUT_MS,
      easing: Easing.in(Easing.quad),
      useNativeDriver: true,
    });
    a.start(({finished}) => {
      if (finished) {
        setMounted(false);
        last.current = null;
      }
    });
    return () => a.stop();
  }, [live, v, feature]);
  if (!mounted || !last.current) {
    return null;
  }
  // From 0.01, not 0: what comes in takes the focus (see FadeIn).
  const opacity = v.interpolate({inputRange: [0, 1], outputRange: [live ? 0.01 : 0, 1]});
  return (
    <Animated.View
      collapsable={false}
      pointerEvents={live ? 'box-none' : 'none'}
      style={{position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, opacity}}>
      {last.current}
    </Animated.View>
  );
}
