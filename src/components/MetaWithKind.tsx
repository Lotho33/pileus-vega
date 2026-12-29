// An episode's meta line with Filler/Riassunto in its colour
// (episode_kind.dart's episodeMetaSpan). Empty parts are skipped; `kind` goes
// at `at` (clamped; default after the first part: "24 min · Filler · trama…").
//
// Separate Texts in a row, not a coloured Text nested in one: Vega places a
// nested style by UTF-8 bytes, so every "·" (or accented letter) before it
// moved the colour one letter on — "Filler" with its "Fi" still grey.

import React from 'react';
import {StyleProp, StyleSheet, TextStyle, View} from 'react-native';
import {Text} from './Text';
import {EPISODE_KIND_COLOR} from '../core/episodeKind';

const SEP = '  ·  ';

export function MetaWithKind({
  parts,
  kind = '',
  at = 1,
  style,
}: {
  parts: string[];
  kind?: string;
  at?: number;
  /** The line's text style; one line, cut at its end. */
  style?: StyleProp<TextStyle>;
}) {
  const words = parts.filter(Boolean);
  if (!kind) {
    return (
      <Text style={style} numberOfLines={1}>
        {words.join(SEP)}
      </Text>
    );
  }
  const i = Math.max(0, Math.min(at, words.length));
  const before = words.slice(0, i).join(SEP);
  const after = words.slice(i).join(SEP);
  const {fontSize = 14, marginTop, ...text} = StyleSheet.flatten(style) ?? {};
  const line = {...text, fontSize};
  const dot = <Text style={[line, {marginHorizontal: fontSize * 0.5}]}>·</Text>;
  return (
    <View style={[styles.row, {marginTop}]}>
      {before ? (
        // Alone before the word it gives way; with a tail, the tail does.
        <Text style={[line, after ? null : styles.shrink]} numberOfLines={1}>
          {before}
        </Text>
      ) : null}
      {before ? dot : null}
      <Text style={[line, styles.kind]}>{kind}</Text>
      {after ? dot : null}
      {after ? (
        <Text style={[line, styles.shrink]} numberOfLines={1}>
          {after}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', flexShrink: 1},
  shrink: {flexShrink: 1},
  kind: {color: EPISODE_KIND_COLOR, fontWeight: '600'},
});
