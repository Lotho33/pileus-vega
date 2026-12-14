// The app's Text on the web build (Samsung): the browser picks the DM Sans
// file from fontWeight/fontStyle itself (one 'DMSans' family with a face per
// weight, web/index.html), so no per-render StyleSheet.flatten to choose a
// family as on Vega (Text.tsx) — on the TV's slow engine that flatten was a
// visible share of every key press.
import React, {forwardRef} from 'react';
import {StyleSheet, Text as RNText, TextProps, TextStyle} from 'react-native';

const base = StyleSheet.create({t: {fontFamily: 'DMSans'}}).t;

export const Text = forwardRef<RNText, TextProps>(function Text(props, ref) {
  return <RNText ref={ref} {...props} style={props.style ? [base, props.style] : base} />;
});

export type {TextStyle};
