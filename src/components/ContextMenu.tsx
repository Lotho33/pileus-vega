// Small modal menu (long-press on a card), like _CardContextMenu and
// _CwContextMenu in pileus-player: a title, then one row per action. Focus is
// trapped in it and starts on the first row; Back closes it.
// It opens while OK is still held: the release would "press" the first row,
// so that one press is dropped — and only that one: the next OK goes down
// fresh and counts at once, however quickly it follows.

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import {FocusTint, PopIn, useFocusScale, usePresenceLeaving} from './Motion';
import {Animated} from 'react-native';
import {Text} from './Text';
import {TVFocusGuideView, useKeplerBackHandler, useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {focusSoon} from '../core/focus';
import {colors, px, scaledStyles} from '../theme';
import {Icon, IconName} from './Icon';

export interface MenuAction {
  icon: IconName;
  label: string;
  /** Red label and icon (removals). */
  destructive?: boolean;
  onPress: () => void;
}

const DESTRUCTIVE = '#EF4444';
// If the opening key's release never shows up (opened some other way).
const ARM_FALLBACK_MS = 1200;

function MenuRow({action, first, armed}: {action: MenuAction; first: boolean; armed: () => boolean}) {
  const ref = useRef<View>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => (first ? focusSoon(() => ref.current) : undefined), [first]);
  // CwMenuButton: the row's own colour, also for its focus tint and border.
  const color = action.destructive ? DESTRUCTIVE : colors.textMid;
  const tint = action.destructive ? '239,68,68' : '255,255,255';
  const zoom = useFocusScale(focused, 1.03);
  return (
    <Animated.View collapsable={false} style={{transform: [{scale: zoom}]}}>
      <Pressable
        ref={ref}
        accessibilityLabel={action.label}
        hasTVPreferredFocus={first}
        onFocus={() => {
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
        }}
        onPress={() => armed() && action.onPress()}
        style={styles.row}>
        <FocusTint
          on={focused}
          inset={px(3)}
          style={[styles.rowOn, {backgroundColor: `rgba(${tint},0.14)`, borderColor: `rgba(${tint},0.55)`}]}
        />
        <Icon name={action.icon} size={px(44)} color={color} />
        <Text style={[styles.label, {color}]} numberOfLines={1}>
          {action.label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

export function ContextMenu({
  title,
  actions,
  onClose,
  wide,
}: {
  /** _CwContextMenu (480 wide) rather than _CardContextMenu (400). */
  wide?: boolean;
  title: string;
  actions: MenuAction[];
  onClose: () => void;
}) {
  // Fading out after it closed (Presence): Back is for what's under it. The
  // traps go with it (like PluginNav's !inert): the caller's refocus lands
  // inside the fade, and with the traps still on it cannot leave the popup —
  // it is stranded on the node the unmount at POPUP_OUT_MS takes away.
  const leaving = usePresenceLeaving();
  const leavingRef = useRef(false);
  leavingRef.current = leaving;
  const keplerBack = useKeplerBackHandler();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const sub = keplerBack.addEventListener('hardwareBackPress', () => {
      if (leavingRef.current) {
        return false;
      }
      onCloseRef.current();
      return true;
    });
    return () => sub.remove();
  }, [keplerBack]);

  const armedRef = useRef(false);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const arm = (ms: number) => {
    if (armTimer.current) {
      clearTimeout(armTimer.current);
    }
    armTimer.current = setTimeout(() => (armedRef.current = true), ms);
  };
  useEffect(() => {
    arm(ARM_FALLBACK_MS);
    return () => {
      if (armTimer.current) {
        clearTimeout(armTimer.current);
      }
    };
  }, []);
  // 'held' until the opening OK goes up, then 'released' until a new OK goes
  // down: that key-down arms the rows, so its own press works. The opening
  // release's press (whichever side of its key-up it lands) finds them inert.
  const phase = useRef<'held' | 'released'>('held');
  // Registered once: kepler re-subscribes the native listener whenever the
  // handler identity changes, so it is held in a ref (as in PlayerScreen).
  const keyHandler = useRef<Parameters<typeof useTVEventHandler>[0]>(() => {});
  keyHandler.current = evt => {
    // Vega names OK 'enter' ('select' elsewhere).
    if (armedRef.current || (evt.eventType !== 'select' && evt.eventType !== 'enter')) {
      return;
    }
    if (evt.eventKeyAction === 1) {
      phase.current = 'released';
      arm(ARM_FALLBACK_MS);
    } else if (phase.current === 'released') {
      if (armTimer.current) {
        clearTimeout(armTimer.current);
      }
      armedRef.current = true;
    } else {
      // Repeats of the held key push the fallback back.
      arm(ARM_FALLBACK_MS);
    }
  };
  useTVEventHandler(useCallback(evt => keyHandler.current(evt), []));
  const armed = () => armedRef.current;
  return (
    <PopIn style={styles.scrim}>
      <TVFocusGuideView
        style={[styles.card, wide ? styles.cardWide : styles.cardNarrow]}
        trapFocusLeft={!leaving}
        trapFocusRight={!leaving}
        trapFocusUp={!leaving}
        trapFocusDown={!leaving}>
        <Text style={styles.title} numberOfLines={2}>
          {title}
        </Text>
        <View style={styles.list}>
          {actions.map((a, i) => (
            <MenuRow key={a.label} action={a} first={i === 0} armed={armed} />
          ))}
        </View>
      </TVFocusGuideView>
    </PopIn>
  );
}

const styles = scaledStyles({
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.54)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Flutter's dp on the 540 canvas, ×2.
  card: {borderRadius: 32, backgroundColor: '#14141F'},
  cardWide: {width: 960, paddingHorizontal: 64, paddingVertical: 56},
  cardNarrow: {width: 800, paddingHorizontal: 56, paddingVertical: 48},
  title: {color: colors.textHigh, fontSize: 36, fontWeight: '700'},
  list: {marginTop: 44, gap: 16},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 28,
    paddingHorizontal: 32,
    paddingVertical: 28,
    borderRadius: 999,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  // Pill-shaped like the side menu's rows.
  rowOn: {borderRadius: 999, borderWidth: 3},
  label: {flex: 1, fontSize: 32},
});
