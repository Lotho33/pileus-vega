import React, {forwardRef, useState} from 'react';
import {Animated, Pressable, StyleProp, View, ViewStyle} from 'react-native';
import {FocusTint, useFocusScale} from './Motion';
import {Text} from './Text';
import {colors, font, px, scaledStyles, space} from '../theme';
import {Spinner} from './Spinner';

interface Props {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  primary?: boolean;
  hasTVPreferredFocus?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export const FocusButton = forwardRef<View, Props>(function FocusButton(
  {label, onPress, disabled, busy, primary, hasTVPreferredFocus, style, testID},
  ref,
) {
  const [focused, setFocused] = useState(false);
  const zoom = useFocusScale(focused, 1.06);
  return (
    <Animated.View collapsable={false} style={{transform: [{scale: zoom}]}}>
      <Pressable
        ref={ref}
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled || busy}
        hasTVPreferredFocus={hasTVPreferredFocus}
        onFocus={() => {
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
        }}
        onPress={onPress}
        style={[styles.base, primary && styles.primary, (disabled || busy) && styles.disabled, style]}>
        {/* The white ring fades in with the zoom instead of snapping. */}
        <FocusTint on={focused} inset={px(3)} style={styles.focused} />
        {busy ? (
          <Spinner color={colors.textHigh} />
        ) : (
          <Text style={[styles.label, focused && styles.labelFocused]}>{label}</Text>
        )}
      </Pressable>
    </Animated.View>
  );
});

const styles = scaledStyles({
  base: {
    minWidth: 220,
    height: 64,
    paddingHorizontal: space.m,
    borderRadius: 32,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.surface2,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  primary: {backgroundColor: colors.primary},
  focused: {
    borderRadius: 32,
    borderWidth: 3,
    borderColor: colors.textHigh,
  },
  disabled: {opacity: 0.5},
  label: {color: colors.textMid, fontSize: font.body, fontWeight: '600'},
  labelFocused: {color: colors.textHigh},
});
