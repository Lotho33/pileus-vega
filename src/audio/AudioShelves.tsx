// Rows of square covers one above the other (pileus-player's tv_shelves.dart):
// ↑/↓ change row here, ←/→ are CarouselRow's. The active row is at the top,
// the next ones show below it.

import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Animated, Easing, View} from 'react-native';
import {useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {Text} from '../components/Text';
import {RowSkeleton} from '../components/Skeleton';
import {lowPowerUi} from '../core/lowPower';
import {remoteAccessAsking} from '../core/remote';
import {useFocusGate} from '../core/focus';
import type {CatalogItem} from '../gen/media';
import {captionBlock, CarouselRow, FocusRequest} from '../home/CarouselRow';
import {captionFont, homeRowLayout, HomeLayout} from '../home/layout';
import type {CardModel} from '../home/model';
import {colors, scaledStyles} from '../theme';

export interface Shelf {
  id: string;
  title: string;
  /** Empty: still loading (a skeleton, focus passes when it is in). */
  cards: CardModel[];
  /** What the card at `index` plays around it, when it is not the row's own list. */
  itemsFor?: (index: number) => CatalogItem[];
  loadMore?: {loading: boolean; failed: boolean; onLoad: () => void};
}

const GLIDE_MS = 240;
/** ↑/↓ held: a row at most this often. */
const HOLD_STEP_MS = 220;
/** Rows drawn above and below the active one. */
const AROUND = 2;

export function AudioShelves({
  shelves,
  L: home,
  inactive,
  refocus,
  highlightFirst = false,
  onTop,
  onLeftEdge,
  onPress,
  onActive,
}: {
  shelves: Shelf[];
  L: HomeLayout;
  /** Something else owns focus and the remote. */
  inactive: boolean;
  /** A new token focuses the active row: its first card, or (`restore`) the one it was on. */
  refocus: {token: number; restore: boolean};
  highlightFirst?: boolean;
  /** ↑ on the first row. */
  onTop?: () => void;
  onLeftEdge?: () => void;
  onPress: (shelf: Shelf, index: number) => void;
  /** Where focus is: the row's place and the card's. */
  onActive?: (row: number, card: number) => void;
}) {
  const L = useMemo(() => {
    const r = homeRowLayout(home, 'poster');
    return {...r, posterH: r.posterW};
  }, [home]);
  const captionFs = captionFont(L.H);
  const titleFs = L.H * 0.028;
  const headerH = Math.round(titleFs * 1.35);
  const rowH = headerH + Math.round(Math.round(L.posterH) * 1.2 + captionBlock(captionFs));

  const [activeId, setActiveId] = useState('');
  const found = shelves.findIndex(s => s.id === activeId);
  // The first row with something in it, until ↑/↓ choose one.
  const active =
    found >= 0
      ? found
      : Math.max(
          0,
          shelves.findIndex(s => s.cards.length > 0),
        );
  const cardOf = useRef(new Map<string, number>());
  const [ask, setAsk] = useState<FocusRequest | null>(null);
  const asked = useRef(0);
  // Until a card has had it, the first row to come in takes the focus: a
  // request made while everything was loading had no card to go to.
  const hadFocus = useRef(false);
  const focusCard = useCallback((index: number) => setAsk({index, token: ++asked.current}), []);

  // The row focus was on is gone (a podcast finished): the one now shown.
  const lost = !!activeId && found < 0;
  useEffect(() => {
    if (lost) {
      setActiveId('');
      if (!inactive) {
        focusCard(0);
      }
    }
  }, [lost, inactive, focusCard]);

  const activeRef = useRef({id: '', active: 0});
  activeRef.current = {id: shelves[active]?.id ?? '', active};
  useEffect(() => {
    if (refocus.token) {
      const {id} = activeRef.current;
      focusCard(refocus.restore ? cardOf.current.get(id) ?? 0 : 0);
    }
  }, [refocus, focusCard]);

  const y = useRef(new Animated.Value(0)).current;
  const first = useRef(true);
  useEffect(() => {
    const to = -active * rowH;
    if (first.current || lowPowerUi()) {
      first.current = false;
      y.setValue(to);
      return;
    }
    Animated.timing(y, {
      toValue: to,
      duration: GLIDE_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [active, rowH, y]);

  const gate = useFocusGate(inactive);
  const down = useRef<string | null>(null);
  const lastStep = useRef(0);
  const keyHandler = useRef<Parameters<typeof useTVEventHandler>[0]>(() => {});
  keyHandler.current = evt => {
    if (evt.eventType !== 'up' && evt.eventType !== 'down') {
      return;
    }
    if (evt.eventKeyAction === 1) {
      down.current = null;
      return;
    }
    const held = down.current === evt.eventType;
    down.current = evt.eventType;
    if (gate() || remoteAccessAsking()) {
      return;
    }
    const now = Date.now();
    if (held && now - lastStep.current < HOLD_STEP_MS) {
      return;
    }
    const to = active + (evt.eventType === 'down' ? 1 : -1);
    if (to < 0) {
      if (!held) {
        onTop?.();
      }
      return;
    }
    const next = shelves[to];
    if (!next?.cards.length) {
      return; // the last row, or one still loading
    }
    lastStep.current = now;
    setActiveId(next.id);
    focusCard(cardOf.current.get(next.id) ?? 0);
  };
  useTVEventHandler(useCallback(evt => keyHandler.current(evt), []));

  return (
    <View style={styles.view}>
      <Animated.View collapsable={false} style={[styles.strip, {transform: [{translateY: y}]}]}>
        {shelves.map((s, i) => (
          <View key={s.id} style={{height: rowH}}>
            {Math.abs(i - active) > AROUND ? null : (
              <>
                <Text
                  style={[
                    styles.title,
                    {fontSize: titleFs, height: headerH, lineHeight: headerH, marginLeft: L.hPad},
                    i === active && styles.titleOn,
                  ]}
                  numberOfLines={1}>
                  {s.title}
                </Text>
                {s.cards.length ? (
                  <CarouselRow
                    cards={s.cards}
                    variant="poster"
                    L={L}
                    captionFs={captionFs}
                    trapVertical
                    isInactive={gate}
                    takeFocus={!inactive && i === active && !hadFocus.current}
                    focusRequest={i === active ? ask : null}
                    highlightFirst={highlightFirst && i === active}
                    onFocusCard={index => {
                      hadFocus.current = true;
                      cardOf.current.set(s.id, index);
                      if (activeRef.current.id !== s.id || !activeId) {
                        setActiveId(s.id);
                      }
                      onActive?.(i, index);
                    }}
                    onLeftEdge={onLeftEdge}
                    onPressCard={index => !gate() && s.cards[index] && onPress(s, index)}
                    loadMore={s.loadMore}
                  />
                ) : (
                  <RowSkeleton L={home} square />
                )}
              </>
            )}
          </View>
        ))}
      </Animated.View>
    </View>
  );
}

const styles = scaledStyles({
  view: {flex: 1, overflow: 'hidden'},
  strip: {position: 'absolute', left: 0, right: 0, top: 0},
  title: {color: colors.textMid, fontWeight: '700'},
  titleOn: {color: colors.textHigh},
});
