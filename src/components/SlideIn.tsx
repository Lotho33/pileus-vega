// A panel that slides in from the left edge and back out (the side nav).
// Animated with the native driver: Reanimated re-commits the whole view
// tree each frame on Vega.

import React, {useMemo} from 'react';
import {Animated, Easing} from 'react-native';
import {useInOut} from './Motion';
import type {StyleProp, ViewStyle} from 'react-native';
import type {MotionFeature} from '../core/motion';

export interface SlideInProps {
  /** On its way out. */
  leaving: boolean;
  feature: MotionFeature;
  /** 0: already in (no entrance). */
  inMs: number;
  outMs: number;
  /** How far off-screen it starts (its width). */
  width: number;
  style: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

// Starts from rest, peaks gently, settles. Measured on the Fire TV frame by
// frame: an ease-out cubic (fastest on its first frame) jumped 21% of the
// panel's width in the first frame opening and 37% closing — the "snap"
// seen; Material's emphasized curve started softly but then moved 70 px in
// one frame. This one peaks at about twice the average speed.
export const SLIDE = Easing.bezier(0.3, 0, 0.3, 1);

export function SlideIn({leaving, feature, inMs, outMs, width, style, children}: SlideInProps) {
  const t = useInOut(leaving, feature, inMs, outMs, SLIDE);
  // One node for the panel's life: a new interpolation at each render
  // re-attached the slide mid-way.
  const slide = useMemo(() => t.interpolate({inputRange: [0, 1], outputRange: [-width, 0]}), [t, width]);
  return (
    <Animated.View collapsable={false} style={[style, {transform: [{translateX: slide}]}]}>
      {children}
    </Animated.View>
  );
}
