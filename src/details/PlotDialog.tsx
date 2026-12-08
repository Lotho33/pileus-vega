// The whole plot of a title, in a scrolling dialog ("Trama" on the details
// pages): there the plot is cut to a few lines and a Text can't take focus to
// scroll. ↑/↓ scroll, OK or Back close.

import React, {useEffect, useRef, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, useWindowDimensions, View} from 'react-native';
import {Text} from '../components/Text';
import {TVFocusGuideView, useKeplerBackHandler, useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {Icon} from '../components/Icon';
import {focusSoon} from '../core/focus';
import {colors, px} from '../theme';

export function PlotDialog({title, text, onClose}: {title: string; text: string; onClose: () => void}) {
  const {width: W, height: H} = useWindowDimensions();
  const keplerBack = useKeplerBackHandler();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const sub = keplerBack.addEventListener('hardwareBackPress', () => {
      onCloseRef.current();
      return true;
    });
    return () => sub.remove();
  }, [keplerBack]);

  const scroll = useRef<ScrollView>(null);
  const offset = useRef(0);
  const maxOffset = useRef(0);
  const viewH = useRef(0);
  const contentH = useRef(0);
  const [scrollable, setScrollable] = useState(false);
  const measure = () => {
    maxOffset.current = Math.max(0, contentH.current - viewH.current);
    setScrollable(maxOffset.current > 1);
  };
  const step = H * 0.12;
  useTVEventHandler(evt => {
    if (evt.eventKeyAction === 1 || (evt.eventType !== 'down' && evt.eventType !== 'up')) {
      return;
    }
    const next = offset.current + (evt.eventType === 'down' ? step : -step);
    offset.current = Math.max(0, Math.min(maxOffset.current, next));
    scroll.current?.scrollTo({y: offset.current, animated: true});
  });

  const close = useRef<View>(null);
  useEffect(() => focusSoon(() => close.current), []);

  const fs = H * (24 / 1080);
  return (
    <View style={styles.scrim}>
      <TVFocusGuideView
        style={[styles.card, {width: W * 0.62, maxHeight: H * 0.78, padding: H * (40 / 1080)}]}
        trapFocusLeft
        trapFocusRight
        trapFocusUp
        trapFocusDown>
        <Text style={[styles.label, {fontSize: H * (16 / 1080)}]}>TRAMA</Text>
        <Text style={[styles.title, {fontSize: H * (34 / 1080), marginTop: H * (8 / 1080)}]} numberOfLines={2}>
          {title}
        </Text>
        <ScrollView
          ref={scroll}
          scrollEnabled={false}
          style={{marginTop: H * (20 / 1080), flexGrow: 0}}
          onLayout={e => {
            viewH.current = e.nativeEvent.layout.height;
            measure();
          }}
          onContentSizeChange={(_, h) => {
            contentH.current = h;
            measure();
          }}>
          <Text style={[styles.body, {fontSize: fs, lineHeight: fs * 1.55}]}>{text}</Text>
        </ScrollView>
        <View style={[styles.footer, {marginTop: H * (24 / 1080)}]}>
          <Pressable ref={close} hasTVPreferredFocus onPress={onClose} style={styles.closeBtn}>
            <Icon name="close" size={px(26)} color={colors.textHigh} />
            <Text style={[styles.closeText, {fontSize: H * (20 / 1080)}]}>Chiudi</Text>
          </Pressable>
          {scrollable ? <Text style={[styles.hint, {fontSize: H * (16 / 1080)}]}>↑ ↓ per scorrere</Text> : null}
        </View>
      </TVFocusGuideView>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {borderRadius: 18, backgroundColor: '#0E0E1A', borderWidth: 1, borderColor: colors.border},
  label: {color: colors.textLow, fontWeight: '700', letterSpacing: 2},
  title: {color: colors.textHigh, fontWeight: '700'},
  body: {color: colors.textMid},
  footer: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  closeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 26,
    paddingVertical: 14,
    borderRadius: 16,
    backgroundColor: colors.primary,
  },
  closeText: {color: colors.textHigh, fontWeight: '700'},
  hint: {color: colors.textLow},
});
