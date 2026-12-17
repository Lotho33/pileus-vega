// How a details page comes in: it fades in over the home once it's whole —
// data in and backdrop drawn — instead of a solid background with a spinner
// and then the page in pieces (text first, picture after). The spinner only
// shows when the wait is real, with nothing behind it: a page that was
// ready at once (prefetched details, cached picture) just fades in.

import React, {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react';
import {Animated, Easing, Pressable, StyleSheet, View} from 'react-native';
import {Spinner} from '../components/Spinner';
import {focusSoon} from '../core/focus';
import {motionOn} from '../core/motion';
import * as perf from '../core/perf';
import {colors} from '../theme';
import {DetailsReady} from './common';

/** Longest the page waits for its backdrop before showing anyway. */
const REVEAL_CAP_MS = 1500;
const REVEAL_FADE_MS = 220;
/** Under this, no spinner at all: the page just fades in. */
const SPINNER_AFTER_MS = 350;
// Not 0: an opacity-0 view isn't reliably focusable on Vega, and the page
// takes the focus while it's still coming in.
const HIDDEN = 0.01;

/** Lets anything inside the page say "show it now" (no backdrop to wait for). */
export const RevealNow = createContext<() => void>(() => {});

/**
 * Before the details arrive: holds the focus (full-size and transparent,
 * like PlayerScreen's FocusCatcher) so the home underneath doesn't keep it.
 * The waiting look is DetailsReveal's.
 */
export function DetailsLoading() {
  const hold = useRef<View>(null);
  useEffect(() => focusSoon(() => hold.current), []);
  return <Pressable ref={hold} accessibilityLabel="Caricamento" style={styles.hold} />;
}

/** Shows the page on mount, for views with nothing to wait for. */
export function RevealOnMount() {
  const now = useContext(RevealNow);
  useEffect(() => now(), [now]);
  return null;
}

/**
 * The details stack's page: its content (on the page background) fades in
 * once a Backdrop inside reports drawn (DetailsReady), something calls
 * RevealNow, or REVEAL_CAP_MS passes. Meanwhile the home stays visible
 * under it, and a spinner appears only past SPINNER_AFTER_MS.
 */
export function DetailsReveal({children}: {children: React.ReactNode}) {
  const opacity = useRef(new Animated.Value(HIDDEN)).current;
  const [shown, setShown] = useState(false);
  const [slow, setSlow] = useState(false);
  const done = useRef(false);
  const reveal = useCallback(() => {
    if (done.current) {
      return;
    }
    done.current = true;
    perf.end('details ready');
    setShown(true);
    if (!motionOn('detailsReveal')) {
      opacity.setValue(1);
      return;
    }
    Animated.timing(opacity, {
      toValue: 1,
      duration: REVEAL_FADE_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [opacity]);
  useEffect(() => {
    perf.begin('details ready');
    const cap = setTimeout(reveal, REVEAL_CAP_MS);
    const spin = setTimeout(() => setSlow(true), SPINNER_AFTER_MS);
    return () => {
      clearTimeout(cap);
      clearTimeout(spin);
    };
  }, [reveal]);
  return (
    <RevealNow.Provider value={reveal}>
      <DetailsReady.Provider value={reveal}>
        <Animated.View collapsable={false} style={[styles.page, {opacity}]}>
          {children}
        </Animated.View>
        {slow && !shown ? (
          <View pointerEvents="none" style={styles.spinner}>
            <Spinner size="large" style={styles.fill} />
          </View>
        ) : null}
      </DetailsReady.Provider>
    </RevealNow.Provider>
  );
}

const styles = StyleSheet.create({
  page: {...StyleSheet.absoluteFillObject, backgroundColor: colors.bg},
  spinner: {...StyleSheet.absoluteFillObject},
  hold: {...StyleSheet.absoluteFillObject, backgroundColor: 'transparent'},
  fill: {flex: 1},
});
