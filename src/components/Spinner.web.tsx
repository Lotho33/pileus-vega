// Web (Samsung Tizen) build of the spinner: the same three-quarter ring as
// Spinner.tsx, but turned by a CSS animation instead of Animated. On the web
// Animated has no native driver: it rewrote the transform from JS on every
// frame, so the ring stuttered or stopped exactly while the app was busy
// loading — which is when a spinner shows. A CSS transform animation runs on
// the compositor and keeps turning while JS works.

import React from 'react';
import {StyleProp, StyleSheet, View, ViewStyle} from 'react-native';
import {colors, px} from '../theme';

let injected = false;
function injectKeyframes() {
  if (injected || typeof document === 'undefined') return;
  injected = true;
  const s = document.createElement('style');
  s.textContent =
    '@keyframes pileus-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}' +
    '@keyframes pileus-fade{from{opacity:0}to{opacity:1}}';
  document.head.appendChild(s);
}

export function Spinner({
  size = 'small',
  color = colors.primary,
  style,
}: {
  size?: 'small' | 'large' | number;
  color?: string;
  style?: StyleProp<ViewStyle>;
}) {
  injectKeyframes();
  const d = typeof size === 'number' ? size : px(size === 'large' ? 48 : 24);
  const stroke = Math.max(1.5, (d * 2.5) / 30);
  return (
    <View accessibilityLabel="Caricamento" style={[styles.box, style]}>
      <div style={{width: d, height: d, animation: 'pileus-fade 220ms ease-out both'}}>
        <div
          style={{
            boxSizing: 'border-box',
            width: d,
            height: d,
            borderRadius: '50%',
            border: `${stroke}px solid ${color}`,
            borderTopColor: 'transparent',
            animation: 'pileus-spin 1s linear infinite',
            willChange: 'transform',
          }}
        />
      </div>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {alignItems: 'center', justifyContent: 'center'},
});
