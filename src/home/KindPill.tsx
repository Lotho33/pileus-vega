// Video · Musica · Podcast at the top of the side menu (home/PluginNav.tsx).
// One focusable, like a settings stepper: ←/→ change the kind, and with it the
// list below, without opening anything; at the ends they do nothing.

import React, {forwardRef, useCallback, useRef, useState} from 'react';
import {Pressable, useWindowDimensions, View} from 'react-native';
import {useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {Icon} from '../components/Icon';
import {Text} from '../components/Text';
import {colors, scaledStyles} from '../theme';
import type {HomeLayout} from './layout';
import {NAV_KINDS, NavKind, pillFit} from './navKinds';

/** The panel's side margin, as its rows', and the frame around the segments. */
const MARGIN = 16;
const FRAME = 9;

export const KindPill = forwardRef<
  View,
  {
    kinds: NavKind[];
    kind: NavKind;
    L: HomeLayout;
    inert: boolean;
    /** The row ↓ goes to. */
    below: number | undefined;
    onKind: (k: NavKind) => void;
    /** OK: into the list. */
    onEnter: () => void;
    onFocusChange: (on: boolean) => void;
  }
>(function KindPill({kinds, kind, L, inert, below, onKind, onEnter, onFocusChange}, ref) {
  const [focused, setFocused] = useState(false);
  const {fontScale = 1} = useWindowDimensions();
  const u = L.H / 1080;
  const fit = pillFit(kinds, L.navW / u - 2 * (MARGIN + FRAME), fontScale || 1);
  // Registered once: kepler re-subscribes the native listener whenever the
  // handler identity changes (as in PlayerScreen).
  const keyHandler = useRef<Parameters<typeof useTVEventHandler>[0]>(() => {});
  keyHandler.current = evt => {
    if (!focused || inert || evt.eventKeyAction === 1) {
      return;
    }
    const step = evt.eventType === 'left' ? -1 : evt.eventType === 'right' ? 1 : 0;
    const to = step ? kinds[kinds.indexOf(kind) + step] : undefined;
    if (to) {
      onKind(to);
    }
  };
  useTVEventHandler(useCallback(evt => keyHandler.current(evt), []));
  const shown = NAV_KINDS.filter(k => kinds.includes(k.kind));
  return (
    <Pressable
      ref={ref}
      {...({nextFocusDown: below} as object)}
      focusable={!inert}
      accessibilityLabel={`Tipo: ${shown.find(k => k.kind === kind)?.label}`}
      onFocus={() => {
        setFocused(true);
        onFocusChange(true);
      }}
      onBlur={() => {
        setFocused(false);
        onFocusChange(false);
      }}
      onPress={onEnter}
      style={[
        styles.pill,
        {marginHorizontal: MARGIN * u, marginBottom: 12 * u, padding: (FRAME - 4) * u},
        focused && styles.pillFocused,
      ]}>
      {shown.map(k => {
        const on = k.kind === kind;
        const color = on ? colors.bg : focused ? colors.textHigh : colors.textMid;
        return (
          <View
            key={k.kind}
            style={[styles.segment, {paddingHorizontal: fit.pad * u, paddingVertical: 12 * u}, on && styles.segmentOn]}>
            {fit.icon ? (
              <View style={{marginRight: fit.pad * u}}>
                <Icon name={k.icon} size={fit.icon * u} color={color} />
              </View>
            ) : null}
            <Text style={[styles.word, {color, fontSize: fit.font * u}]} numberOfLines={1}>
              {k.label}
            </Text>
          </View>
        );
      })}
    </Pressable>
  );
});

const styles = scaledStyles({
  pill: {
    flexDirection: 'row',
    borderRadius: 28,
    borderWidth: 4,
    borderColor: colors.border,
    backgroundColor: 'rgba(13,13,26,0.75)',
  },
  pillFocused: {borderColor: colors.primary},
  // Grows from its own width, so the longer word gets the wider segment.
  segment: {flexGrow: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderRadius: 20},
  segmentOn: {backgroundColor: colors.textHigh},
  word: {fontWeight: '600'},
});
