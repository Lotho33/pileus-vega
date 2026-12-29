// Video · Musica · Podcast at the top of the side menu (home/PluginNav.tsx).
// One focusable, like a settings stepper: ←/→ change the kind, and with it the
// list below, without opening anything; at the ends they do nothing.

import React, {forwardRef, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Animated, Pressable, useWindowDimensions, View} from 'react-native';
import {useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {Icon} from '../components/Icon';
import {SLIDE} from '../components/SlideIn';
import {Text} from '../components/Text';
import {motionOn} from '../core/motion';
import {colors, scaledStyles} from '../theme';
import type {HomeLayout} from './layout';
import {NAV_KINDS, NavKind, pillFit} from './navKinds';

/** The panel's side margin, as its rows', and the frame around the segments. */
const MARGIN = 16;
const FRAME = 9;

/** The white going to another kind, and that kind's list coming in. */
export const KIND_MS = 180;

interface Box {
  x: number;
  width: number;
}

/**
 * The white under the chosen word, sliding. One per kind, each as wide as its
 * own segment, all following `pos` (the index of the kind, eased): only the
 * nearest one shows, stretched on the way to the width in between. Transforms
 * and opacity only, so the native driver runs it and a new press simply sends
 * it elsewhere from where it is.
 */
function thumbStyle(pos: Animated.Value, boxes: Box[], i: number) {
  const at = boxes.map((_, n) => n);
  const centre = (b: Box) => b.x + b.width / 2;
  return {
    left: boxes[i].x,
    width: boxes[i].width,
    opacity: pos.interpolate({
      inputRange: [i - 0.51, i - 0.5, i + 0.5, i + 0.51],
      outputRange: [0, 1, 1, 0],
      extrapolate: 'clamp',
    }),
    transform: [
      {translateX: pos.interpolate({inputRange: at, outputRange: boxes.map(b => centre(b) - centre(boxes[i]))})},
      {scaleX: pos.interpolate({inputRange: at, outputRange: boxes.map(b => b.width / boxes[i].width)})},
    ],
  };
}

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
  const at = shown.findIndex(k => k.kind === kind);
  const pos = useRef(new Animated.Value(at)).current;
  const count = useRef(shown.length);
  useEffect(() => {
    // Another set of kinds: the indexes mean something else, no slide.
    const same = count.current === shown.length;
    count.current = shown.length;
    if (!same || inert || !motionOn('navKinds')) {
      pos.setValue(at);
      return;
    }
    const a = Animated.timing(pos, {toValue: at, duration: KIND_MS, easing: SLIDE, useNativeDriver: true});
    a.start();
    return () => a.stop();
  }, [at, shown.length, inert, pos]);
  // Until the segments have been laid out the white is the segment's own.
  const [boxes, setBoxes] = useState<Partial<Record<NavKind, Box>>>({});
  const ids = shown.map(k => k.kind).join();
  const moving = useMemo(() => {
    const all = (ids.split(',') as NavKind[]).map(k => boxes[k]);
    if (all.length < 2 || !all.every((b): b is Box => !!b && b.width > 0)) {
      return null;
    }
    return all.map((_, i) => ({
      thumb: thumbStyle(pos, all as Box[], i),
      // The word turns dark as the white gets to it.
      dark: pos.interpolate({
        inputRange: [i - 0.6, i - 0.4, i + 0.4, i + 0.6],
        outputRange: [0, 1, 1, 0],
        extrapolate: 'clamp',
      }),
    }));
  }, [boxes, ids, pos]);
  const content = (k: (typeof shown)[number], color: string) => (
    <>
      {fit.icon ? (
        <View style={{marginRight: fit.pad * u}}>
          <Icon name={k.icon} size={fit.icon * u} color={color} />
        </View>
      ) : null}
      <Text style={[styles.word, {color, fontSize: fit.font * u}]} numberOfLines={1}>
        {k.label}
      </Text>
    </>
  );
  const pad = {paddingHorizontal: fit.pad * u, paddingVertical: 12 * u};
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
      {moving?.map((m, i) => (
        <Animated.View
          key={`thumb${i}`}
          collapsable={false}
          pointerEvents="none"
          style={[styles.thumb, {top: (FRAME - 4) * u, bottom: (FRAME - 4) * u}, m.thumb]}
        />
      ))}
      {shown.map((k, i) => {
        const on = !moving && k.kind === kind;
        const color = on ? colors.bg : focused ? colors.textHigh : colors.textMid;
        return (
          <View
            key={k.kind}
            onLayout={e => {
              const {x, width} = e.nativeEvent.layout;
              setBoxes(b => (b[k.kind]?.x === x && b[k.kind]?.width === width ? b : {...b, [k.kind]: {x, width}}));
            }}
            style={[styles.segment, pad, on && styles.segmentOn]}>
            {content(k, color)}
            {moving ? (
              <Animated.View
                collapsable={false}
                pointerEvents="none"
                style={[styles.segment, styles.dark, pad, {opacity: moving[i].dark}]}>
                {content(k, colors.bg)}
              </Animated.View>
            ) : null}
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
  thumb: {position: 'absolute', borderRadius: 20, backgroundColor: colors.textHigh},
  dark: {position: 'absolute', left: 0, right: 0, top: 0, bottom: 0},
  segmentOn: {backgroundColor: colors.textHigh},
  word: {fontWeight: '600'},
});
