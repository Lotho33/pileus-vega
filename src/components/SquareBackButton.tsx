// The square "back" button of the full pages opened from the side nav
// (pileus-player's TvBackButton, the settings pages' one): an arrow in a
// rounded square, accent fill and border when focused.

import React, {forwardRef, useState} from 'react';
import {Animated, Pressable, View} from 'react-native';
import {FocusTint, useFocusScale} from './Motion';
import {Icon} from './Icon';
import {colors, px, scaledStyles} from '../theme';

export const SquareBackButton = forwardRef<View, {s: number; onPress: () => void}>(function SquareBackButton(
  {s, onPress},
  ref,
) {
  const [focused, setFocused] = useState(false);
  const zoom = useFocusScale(focused, 1.06);
  return (
    <Animated.View collapsable={false} style={{transform: [{scale: zoom}]}}>
      <Pressable
        ref={ref}
        accessibilityLabel="Indietro"
        onFocus={() => {
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
        }}
        onPress={onPress}
        style={[styles.back, {padding: 10 * s, borderRadius: 20 * s}]}>
        <FocusTint on={focused} inset={px(2)} style={[styles.focused, {borderRadius: 20 * s}]} />
        <Icon name="back" size={28 * s} color={focused ? colors.textHigh : 'rgba(255,255,255,0.7)'} />
      </Pressable>
    </Animated.View>
  );
});

const styles = scaledStyles({
  back: {borderWidth: 2, borderColor: 'transparent', backgroundColor: 'rgba(255,255,255,0.05)'},
  focused: {borderWidth: 2, borderColor: colors.primary, backgroundColor: 'rgba(124,106,247,0.22)'},
});
