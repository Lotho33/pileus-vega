// The player's info panel (player_info_panel.dart): a translucent column on
// the right with what is known about the title playing — the video keeps
// playing beside it. ↑/↓ scroll, OK closes; Back is the player's (it closes
// the panel first).

import React, {memo, useCallback, useEffect, useRef, useState} from 'react';
import {ScrollView, useWindowDimensions, View} from 'react-native';
import {useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {FadeIn} from '../components/Motion';
import {MetaWithKind} from '../components/MetaWithKind';
import {Text} from '../components/Text';
import {colors, scaledStyles} from '../theme';
import type {PlayerInfo} from './playerInfo';

// Memoised: the player re-renders on every timeupdate (~4 a second) while this
// panel is open, and its props never change until it is closed.
export const InfoPanel = memo(function InfoPanel({
  base,
  details,
  onClose,
}: {
  base: PlayerInfo;
  details: Promise<PlayerInfo> | null;
  onClose: () => void;
}) {
  const [info, setInfo] = useState(base);
  const [loading, setLoading] = useState(!!details);
  const scroll = useRef<ScrollView>(null);
  const offset = useRef(0);
  const {width, height} = useWindowDimensions();

  useEffect(() => {
    let alive = true;
    setInfo(base);
    setLoading(!!details);
    details
      ?.then(full => alive && setInfo(full))
      .catch(() => {})
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [base, details]);

  // Registered once: kepler re-subscribes the native listener whenever the
  // handler identity changes (as in PlayerScreen).
  const keyHandler = useRef<Parameters<typeof useTVEventHandler>[0]>(() => {});
  keyHandler.current = evt => {
    if (evt.eventKeyAction === 1) {
      return;
    }
    const t = evt.eventType;
    if (t === 'down' || t === 'up') {
      offset.current = Math.max(0, offset.current + (t === 'down' ? 1 : -1) * height * 0.12);
      scroll.current?.scrollTo({y: offset.current, animated: true});
    } else if (t === 'select' || t === 'enter' || t === 'info' || t === 'menu') {
      onClose();
    }
  };
  useTVEventHandler(useCallback(evt => keyHandler.current(evt), []));

  return (
    // Slides in from the right edge (its way out is the player's Presence fade).
    <FadeIn
      dx={width * 0.05}
      duration={240}
      feature="player"
      style={[styles.panel, {width: width * 0.38}]}
      pointerEvents="box-none">
      <ScrollView
        ref={scroll}
        focusable={false}
        onScroll={e => {
          offset.current = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={64}
        contentContainerStyle={styles.content}>
        {info.overline ? <Text style={styles.overline}>{info.overline}</Text> : null}
        {info.badge || info.kind ? (
          // A box of its own: the line gives way (flexShrink) to what is beside
          // it, and straight in this column it gave way in height instead,
          // leaving the title drawn over it.
          <View style={styles.badgeBox}>
            <MetaWithKind parts={[info.badge]} kind={info.kind} style={styles.badge} />
          </View>
        ) : null}
        <Text style={styles.title}>{info.title}</Text>
        {info.facts.length ? (
          <View style={styles.facts}>
            {info.facts.map(f => (
              <View key={f} style={styles.chip}>
                <Text style={styles.chipText}>{f}</Text>
              </View>
            ))}
          </View>
        ) : null}
        {info.genres.length ? <Text style={styles.genres}>{info.genres.join(' · ')}</Text> : null}
        {info.plot ? <Text style={styles.plot}>{info.plot}</Text> : null}
        {info.rows.map(([label, value]) => (
          <Text key={label} style={styles.row}>
            <Text style={styles.rowLabel}>{label} </Text>
            {value}
          </Text>
        ))}
        {loading ? <Text style={styles.hint}>Carico altri dettagli…</Text> : null}
        <Text style={styles.hint}>↑↓ scorri · OK o Indietro per chiudere</Text>
      </ScrollView>
    </FadeIn>
  );
});

// Sizes in 1080p pixels, as the TV player's controls (player_info_panel.dart).
const styles = scaledStyles({
  panel: {position: 'absolute', top: 0, right: 0, bottom: 0, backgroundColor: 'rgba(13,13,26,0.92)'},
  content: {padding: 48, paddingBottom: 72},
  overline: {color: colors.textMid, fontSize: 24, fontWeight: '600'},
  badgeBox: {flexShrink: 0, minHeight: 32, marginTop: 8},
  badge: {color: colors.primary, fontSize: 24, lineHeight: 32, fontWeight: '700'},
  title: {color: colors.textHigh, fontSize: 40, fontWeight: '800', marginTop: 8, lineHeight: 46},
  facts: {flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 18},
  chip: {
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.10)',
  },
  chipText: {color: colors.textHigh, fontSize: 22},
  genres: {color: colors.textMid, fontSize: 22, marginTop: 16},
  plot: {color: 'rgba(242,242,240,0.9)', fontSize: 24, lineHeight: 35, marginTop: 24},
  row: {color: colors.textHigh, fontSize: 22, lineHeight: 30, marginTop: 14},
  rowLabel: {color: colors.textLow},
  hint: {color: colors.textLow, fontSize: 20, marginTop: 24},
});
