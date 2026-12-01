// ★ rating: the star yellow, the number in the line's colour.
//
// Never a nested <Text> for the star: on Vega the inner span's colour runs
// on into the text that follows it, so the number came out yellow too. The
// icon and the number are separate views, like the hero's and the season's.

import React from 'react';
import {StyleProp, StyleSheet, TextStyle, View, ViewStyle} from 'react-native';
import {Text} from './Text';
import {Icon} from './Icon';

export const STAR_COLOR = '#FFD700';

export function Rating({
  value,
  fs,
  textStyle,
  style,
}: {
  value: number;
  fs: number;
  textStyle?: StyleProp<TextStyle>;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.row, style]}>
      <Icon name="star" size={fs * 0.9} color={STAR_COLOR} />
      <Text style={[textStyle, {fontSize: fs, marginLeft: fs * 0.17}]}>{value.toFixed(1)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center'},
});
