// One home row. Like pileus-player's fixed carousel, the focused card stays
// pinned in the first slot and the row slides under it, until the last
// card reaches the right margin: from there focus moves across the last
// visible slots (scrollIdx clamp in fixed_carousel.dart). Sizes are whole
// pixels: with fractional ones the native layout rounds each cell while the
// scroll offset doesn't, and the cards crept off their slots step by step.
//
// ←/→ inside the row are handled here, not by the native focus engine: each
// card sits in a focus guide that traps horizontal moves, and the row steps
// to the neighbour itself. The native engine picks "the nearest view in that
// direction" from on-screen geometry — while the row was still sliding, or
// with the next cell not mounted yet, a held arrow skipped cards or landed
// at the end of the row. Held, the row steps at a fixed pace (HOLD_STEP_MS)
// without animating the slide, so steps never queue up behind it.
//
// Focus the native engine hands the row by itself is redirected (aimFocus):
// coming down from a button it picks the card nearest on screen, and when
// the previous row unmounts it reassigns focus to whatever card sits under
// the old one — both landed mid-row, and the row then slid there.

import React, {forwardRef, memo, useCallback, useEffect, useRef, useState} from 'react';
import {FlatList, Image, Pressable, View} from 'react-native';
import {Text} from '../components/Text';
import {TVFocusGuideView, useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {Icon} from '../components/Icon';
import {focusSoon, requestFocus, SETTLE_MS} from '../core/focus';
import {fillsAtOnce, shouldLoadMore} from '../core/paging';
import {RANK_IMAGE_WIDTH, rankedSlotWidth} from '../core/ranking';
import * as perf from '../core/perf';
import {LandscapeCard, LiveCard, PosterCard} from './Cards';
import type {HomeLayout} from './layout';
import type {CardModel, CardVariant} from './model';
import {colors, px, scaledStyles} from '../theme';
import {Spinner} from '../components/Spinner';

/** Ask the row to focus card `index`; a new `token` repeats the request. */
export interface FocusRequest {
  index: number;
  token: number;
}

interface Props {
  cards: CardModel[];
  variant: CardVariant;
  L: HomeLayout;
  /**
   * True while a panel (nav, search, settings) owns the remote. Focus that
   * strays onto a card meanwhile (the native engine reassigning it) is
   * ignored instead of sliding the row and swapping the hero. A function so
   * it can answer synchronously, before the panel's state has rendered.
   */
  isInactive: () => boolean;
  /** Grab focus on mount (the row just became the active one). */
  takeFocus: boolean;
  focusRequest: FocusRequest | null;
  /** Show the first card as focused while focus is elsewhere (side nav). */
  highlightFirst?: boolean;
  /** Titles under the posters at this font size (details footer). */
  captionFs?: number;
  /** `held`: reached by holding ←/→ (more steps are probably coming). */
  onFocusCard: (index: number, held: boolean) => void;
  /** ←/→ released after holding: focus rests on `index`. */
  onSettle?: (index: number) => void;
  /**
   * A fresh ← on the first card (not one that just got there, not a held
   * one): the host's side nav. Decided here, where the press is known:
   * the host can't tell "was on card 0" from "this press moved to card 0",
   * since on the web the move's focus lands before its own key handler runs.
   */
  onLeftEdge?: () => void;
  onBlurCard?: () => void;
  onPressCard: (index: number) => void;
  /** Select held on a card (context menu). */
  onLongPressCard?: (index: number) => void;
  /**
   * Paging (CarouselLoadMore): `onLoad` is called as soon as focus gets within
   * LOAD_AHEAD_ITEMS cards of the end, so the next page is usually in before
   * the user reaches it. Until then the row ends in a placeholder card; focus
   * parked on it moves onto the first new card when they land. After a
   * failure (`failed`) nothing loads by itself and that card reads "Riprova".
   */
  loadMore?: {loading: boolean; failed: boolean; onLoad: () => void};
  /** A Top 10: each card beside its number (card.rank); fewer fit. */
  ranked?: boolean;
  /**
   * ↑/↓ are the host's alone (the home switches rows in JS): the native
   * engine never moves focus up or down out of a card. Without it, holding ↑
   * let the engine land on some card of the row being swapped in, faster
   * than the redirect to its first card, and the row scrolled right.
   */
  trapVertical?: boolean;
}

// The numbers beside Top 10 cards: rendered once from pileus-player's
// RankNumber (rank_number.dart) — React Native has no outlined text.
const RANK_IMAGES = [
  require('../../assets/image/rank/1.png'),
  require('../../assets/image/rank/2.png'),
  require('../../assets/image/rank/3.png'),
  require('../../assets/image/rank/4.png'),
  require('../../assets/image/rank/5.png'),
  require('../../assets/image/rank/6.png'),
  require('../../assets/image/rank/7.png'),
  require('../../assets/image/rank/8.png'),
  require('../../assets/image/rank/9.png'),
  require('../../assets/image/rank/10.png'),
];

/** A card with its number on the left, the card covering the number's right edge. */
function RankedSlot({rank, w, h, children}: {rank: number; w: number; h: number; children: React.ReactNode}) {
  const img = RANK_IMAGES[rank - 1];
  return (
    <View style={{width: rankedSlotWidth(w), height: h}}>
      {img ? <Image source={img} style={[styles.rank, {width: Math.round(w * RANK_IMAGE_WIDTH), height: h}]} /> : null}
      <View style={styles.rankedCard}>{children}</View>
    </View>
  );
}

// _LoadMoreCardView: a poster-sized placeholder with a spinner, or "Riprova".
const LoadMoreCard = forwardRef<
  View,
  {
    width: number;
    height: number;
    failed: boolean;
    onFocus: () => void;
    onBlur: () => void;
    onPress: () => void;
  }
>(function LoadMoreCard({width, height, failed, onFocus, onBlur, onPress}, ref) {
  const [focused, setFocused] = useState(false);
  const glyph = width * 0.32;
  const tint = focused ? '#fff' : 'rgba(255,255,255,0.6)';
  return (
    <Pressable
      ref={ref}
      accessibilityLabel={failed ? 'Riprova' : 'Caricamento'}
      onFocus={() => {
        setFocused(true);
        onFocus();
      }}
      onBlur={() => {
        setFocused(false);
        onBlur();
      }}
      onPress={() => failed && onPress()}
      style={[styles.more, {width, height}, !failed && styles.morePending, focused && styles.moreFocused]}>
      {failed ? (
        <>
          <Icon name="refresh" size={glyph} color={tint} />
          <Text
            style={[
              styles.moreText,
              {
                fontSize: Math.min(px(40), Math.max(px(22), width * 0.11)),
                marginTop: width * 0.08,
                color: tint,
              },
            ]}>
            Riprova
          </Text>
        </>
      ) : (
        <Spinner />
      )}
    </Pressable>
  );
});

/** Pace of the steps while ←/→ is held (the remote repeats faster). */
const HOLD_STEP_MS = 110;
/** A side-nav highlight outlives the nav by this much at most. */
const HIGHLIGHT_HANDOVER_MS = 600;

export function CarouselRow(p: Props) {
  const list = useRef<FlatList<CardModel>>(null);
  const refs = useRef(new Map<number, View>());
  const w = Math.round(p.variant === 'live' ? p.L.liveW : p.variant === 'landscape' ? p.L.landscapeW : p.L.posterW);
  const h = Math.round(p.variant === 'live' ? p.L.liveH : p.L.posterH);
  const stride = (p.ranked ? rankedSlotWidth(w) : w) + Math.round(p.L.gap);
  // Slots: the cards plus the load-more card; whole cards that fit.
  const slots = p.cards.length + (p.loadMore ? 1 : 0);
  const fit = Math.max(1, Math.floor((p.L.W - p.L.hPad * 2 + p.L.gap) / stride));
  // No state here: a re-render of every cell on each step made the first
  // card's hasTVPreferredFocus pull focus back to it.
  const slideTo = (i: number, animated: boolean) => {
    const f = Math.max(0, Math.min(i, slots - fit));
    list.current?.scrollToOffset({offset: stride * f, animated});
  };

  const getItemLayout = useCallback(
    (_: unknown, index: number) => ({
      length: stride,
      offset: stride * index,
      index,
    }),
    [stride],
  );

  // ── Where focus has to land ──────────────────────────────────────────
  // The card a step or a placement aimed at; with none, focus coming in
  // from outside goes to the card the row is showing (current, below).
  const current = useRef(0);
  const aim = useRef<{index: number; until: number} | null>(null);
  const lastRedirect = useRef(0);
  const aimAt = (index: number) => {
    aim.current = {index, until: Date.now() + AIM_MS};
  };
  /** True when focus on `index` was sent on to the right card instead. */
  const strayFocus = (index: number): boolean => {
    if (p.isInactive()) {
      return false;
    }
    const a = aim.current;
    const target = a && Date.now() < a.until ? a.index : current.current;
    const now = Date.now();
    // A redirect that didn't take: accept where focus is rather than loop.
    if (index === target || now - lastRedirect.current < SETTLE_MS || !requestFocus(nodeAt(target))) {
      aim.current = null;
      return false;
    }
    lastRedirect.current = now;
    return true;
  };

  const takeFocus = useRef(p.takeFocus).current;
  // Preferred focus only until a card of the row has had focus once.
  const settled = useRef(false);
  useEffect(() => {
    if (!takeFocus) {
      return;
    }
    aimAt(0);
    return focusSoon(() => refs.current.get(0));
  }, [takeFocus]);

  const req = p.focusRequest;
  // A request already there when the row mounted was meant for the row it
  // replaced: after closing details on the second card, ↓ built the next
  // row with that same request, which pulled focus to its second card while
  // takeFocus aimed at the first, and the redirects fought over it.
  const mountToken = useRef(req?.token).current;
  useEffect(() => {
    if (!req || req.token === mountToken) {
      return;
    }
    const index = Math.max(0, Math.min(req.index, p.cards.length - 1));
    // Scroll first so the card's cell is mounted before focus lands on it.
    slideTo(index, false);
    aimAt(index);
    return focusSoon(() => refs.current.get(index) ?? refs.current.get(0));
    // Only a new request moves focus, not a reflow of the cards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req?.token]);

  // Focus on the load-more card when the cards grow: go to the first new one.
  const onTrailing = useRef(false);
  const prevLen = useRef(p.cards.length);
  const moreRef = useRef<View>(null);
  useEffect(() => {
    const old = prevLen.current;
    prevLen.current = p.cards.length;
    if (p.cards.length > old && onTrailing.current) {
      onTrailing.current = false;
      slideTo(old, false);
      aimAt(old);
      return focusSoon(() => refs.current.get(old));
    }
    // Shorter (a live row reloaded with fewer events) under a focused card
    // that no longer exists: its cell unmounts and the native engine would
    // pick something at random. Land on the last card instead.
    // Not gated on inRow: the vanishing cell's blur can arrive first.
    if (p.cards.length < old && !p.isInactive() && current.current >= p.cards.length && p.cards.length > 0) {
      const last = p.cards.length - 1;
      current.current = last;
      slideTo(last, false);
      aimAt(last);
      return focusSoon(() => refs.current.get(last));
    }
    // Only a growing list moves anything here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.cards.length]);

  // The first card keeps the nav's highlight until focus is back on it, so
  // closing the nav doesn't blink the focus look off and on again.
  const [highlight, setHighlight] = useState(!!p.highlightFirst);
  useEffect(() => {
    if (p.highlightFirst) {
      setHighlight(true);
      return;
    }
    const t = setTimeout(() => setHighlight(false), HIGHLIGHT_HANDOVER_MS);
    return () => clearTimeout(t);
  }, [p.highlightFirst]);

  // ── ←/→ ──────────────────────────────────────────────────────────────
  const inRow = useRef(false);
  const holding = useRef<{dir: string; last: number; steps: number} | null>(null);
  const pending = useRef<{index: number; t0: number} | null>(null);
  const nodeAt = (i: number) => (i === p.cards.length ? moreRef.current : refs.current.get(i));
  const stepTo = (target: number, animated: boolean) => {
    slideTo(target, animated);
    aimAt(target);
    pending.current = {index: target, t0: Date.now()};
    if (!requestFocus(nodeAt(target))) {
      focusSoon(() => nodeAt(target));
    }
  };
  useTVEventHandler(evt => {
    if (evt.eventType !== 'left' && evt.eventType !== 'right') {
      return;
    }
    if (evt.eventKeyAction === 1) {
      const h = holding.current;
      holding.current = null;
      if (h && h.steps > 1 && inRow.current) {
        p.onSettle?.(current.current);
      }
      return;
    }
    perf.activity();
    if (!inRow.current || p.isInactive()) {
      return;
    }
    const now = Date.now();
    const h = holding.current;
    const repeat = !!h && h.dir === evt.eventType;
    if (repeat && now - h.last < HOLD_STEP_MS) {
      return;
    }
    holding.current = {dir: evt.eventType, last: now, steps: repeat ? h.steps + 1 : 1};
    const target = current.current + (evt.eventType === 'right' ? 1 : -1);
    // ← on the first card is the host's (side nav, filters): the first
    // card's guide lets the native engine through on that side.
    if (target < 0 || target >= slots) {
      if (target < 0 && !repeat) {
        p.onLeftEdge?.();
      }
      return;
    }
    stepTo(target, !repeat);
  });
  const isHeld = () => (holding.current?.steps ?? 0) > 1;
  const focused = (index: number) => {
    current.current = index;
    inRow.current = true;
    const pend = pending.current;
    if (pend && pend.index === index) {
      perf.sample('key→focus', Date.now() - pend.t0);
      pending.current = null;
    }
    if (highlight && !p.highlightFirst) {
      setHighlight(false);
    }
  };

  const Card = p.variant === 'live' ? LiveCard : p.variant === 'landscape' ? LandscapeCard : PosterCard;
  const {onFocusCard, onPressCard} = p;
  // Focus near the end (or on the placeholder): ask for the next page.
  const maybeLoadMore = (index: number) => {
    const m = p.loadMore;
    if (
      m &&
      shouldLoadMore(
        {
          count: p.cards.length,
          hasMore: true,
          loading: m.loading,
          failed: m.failed,
        },
        index,
      )
    ) {
      m.onLoad();
    }
  };

  // Not only when focus moves. A row shorter than a screen and a half shows
  // its loading card from the start: ask for the next page now. And when a
  // page lands while focus still sits within LOAD_AHEAD_ITEMS of the new
  // end, ask for the one after it straight away — waiting for the next key
  // left the spinner card turning with nothing in flight.
  const more = p.loadMore;
  useEffect(() => {
    if (!more) {
      return;
    }
    const s = {count: p.cards.length, hasMore: true, loading: more.loading, failed: more.failed};
    if (fillsAtOnce(s, VISIBLE) || (settled.current && shouldLoadMore(s, current.current))) {
      more.onLoad();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.cards.length, more?.loading, more?.failed, !!more]);

  // What a card does on focus/blur/press, read through a ref so every cell
  // gets the same functions on every render: memo(CardCell) then skips the
  // cards a key press didn't touch. With fresh closures per render each key
  // redrew every visible card of every row (the Samsung web build showed it:
  // hundreds of views per press on a 2018 TV).
  const live = useRef<CellHandlers>(null as unknown as CellHandlers);
  live.current = {
    setRef: (index, v) => {
      if (v) {
        refs.current.set(index, v);
      } else {
        refs.current.delete(index);
      }
    },
    focus: index => {
      if (strayFocus(index)) {
        return;
      }
      // Where focus is, always — ←/→ go from here. Only the rest
      // waits for a panel to be gone: focus handed back while the
      // nav was closing was dropped here, and → then did nothing.
      focused(index);
      if (p.isInactive()) {
        return;
      }
      settled.current = true;
      onTrailing.current = false;
      const held = isHeld();
      slideTo(index, !held);
      onFocusCard(index, held);
      maybeLoadMore(index);
    },
    blur: () => {
      inRow.current = false;
      p.onBlurCard?.();
    },
    press: index => onPressCard(index),
    longPress: index => p.onLongPressCard?.(index),
  };
  const [cellApi] = useState<CellHandlers>(() => ({
    setRef: (i, v) => live.current.setRef(i, v),
    focus: i => live.current.focus(i),
    blur: () => live.current.blur(),
    press: i => live.current.press(i),
    longPress: i => live.current.longPress(i),
  }));

  return (
    <View style={[styles.wrap, {height: h * 1.2 + (p.captionFs ? captionBlock(p.captionFs) : 0)}]}>
      <FlatList
        ref={list}
        horizontal
        data={p.cards}
        keyExtractor={c => c.key}
        getItemLayout={getItemLayout}
        extraData={highlight}
        renderItem={({item, index}) => (
          <CardCell
            Card={Card}
            item={item}
            index={index}
            w={w}
            h={h}
            stride={stride}
            preferred={takeFocus && index === 0 && !settled.current}
            highlight={highlight && index === 0}
            captionFs={p.captionFs}
            ranked={!!p.ranked}
            trapVertical={!!p.trapVertical}
            longPress={!!p.onLongPressCard}
            api={cellApi}
          />
        )}
        ListFooterComponent={
          p.loadMore ? (
            <TVFocusGuideView style={[styles.cell, {width: stride}]} trapFocusLeft trapFocusRight>
              {/* Laid out like a card, caption room and all: on its own it
                  sat centred against the poster and its title together. */}
              <View style={{width: w, height: h + (p.captionFs ? captionBlock(p.captionFs) : 0)}}>
                <LoadMoreCard
                  ref={moreRef}
                  width={w}
                  height={h}
                  failed={p.loadMore.failed}
                  onFocus={() => {
                    if (strayFocus(p.cards.length)) {
                      return;
                    }
                    focused(p.cards.length);
                    if (p.isInactive()) {
                      return;
                    }
                    onTrailing.current = true;
                    slideTo(p.cards.length, !isHeld());
                    maybeLoadMore(p.cards.length);
                  }}
                  onBlur={() => {
                    inRow.current = false;
                  }}
                  onPress={p.loadMore.onLoad}
                />
              </View>
            </TVFocusGuideView>
          ) : null
        }
        showsHorizontalScrollIndicator={false}
        scrollEnabled={false}
        contentContainerStyle={{paddingHorizontal: Math.round(p.L.hPad)}}
        // The visible cards and two more at once; then only about half a
        // screen ahead (focus moves one card per press), in small batches
        // spread out: with three screens' worth in batches of 4 every 50 ms
        // a new row mounted ~20 cards while it came in, and each batch was a
        // 120-190 ms stall on the Fire TV.
        initialNumToRender={VISIBLE + 2}
        maxToRenderPerBatch={2}
        updateCellsBatchingPeriod={150}
        windowSize={2}
      />
    </View>
  );
}

interface CellHandlers {
  setRef: (index: number, v: View | null) => void;
  focus: (index: number) => void;
  blur: () => void;
  press: (index: number) => void;
  longPress: (index: number) => void;
}

/** One card of the row, redrawn only when its own props change. */
const CardCell = memo(function CardCell({
  Card,
  item,
  index,
  w,
  h,
  stride,
  preferred,
  highlight,
  captionFs,
  ranked,
  trapVertical,
  longPress,
  api,
}: {
  Card: typeof PosterCard;
  item: CardModel;
  index: number;
  w: number;
  h: number;
  stride: number;
  preferred: boolean;
  highlight: boolean;
  captionFs?: number;
  ranked: boolean;
  trapVertical: boolean;
  longPress: boolean;
  api: CellHandlers;
}) {
  const setRef = useCallback((v: View | null) => api.setRef(index, v), [api, index]);
  const onFocus = useCallback(() => api.focus(index), [api, index]);
  const onPress = useCallback(() => api.press(index), [api, index]);
  const onLongPress = useCallback(() => api.longPress(index), [api, index]);
  const card = (
    <Card
      ref={setRef}
      card={item}
      width={w}
      height={h}
      preferred={preferred}
      highlight={highlight}
      captionFs={captionFs}
      onFocus={onFocus}
      onBlur={api.blur}
      onPress={onPress}
      onLongPress={longPress ? onLongPress : undefined}
    />
  );
  return (
    <TVFocusGuideView
      style={[styles.cell, {width: stride}]}
      trapFocusLeft={index > 0}
      trapFocusRight
      trapFocusUp={trapVertical}
      trapFocusDown={trapVertical}>
      {ranked ? (
        <RankedSlot rank={item.rank ?? index + 1} w={w} h={h}>
          {card}
        </RankedSlot>
      ) : (
        card
      )}
    </TVFocusGuideView>
  );
});

const VISIBLE = 7;
/** How long a step or placement keeps its claim on where focus lands. */
const AIM_MS = 1000;

/** Room the two caption lines take under a poster. */
export function captionBlock(fs: number): number {
  return fs * 1.3 * 2 + px(8);
}

const styles = scaledStyles({
  wrap: {justifyContent: 'center'},
  cell: {justifyContent: 'center'},
  rank: {position: 'absolute', left: 0, top: 0},
  rankedCard: {position: 'absolute', right: 0, top: 0},
  more: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    borderWidth: 3,
    borderColor: 'rgba(255,255,255,0.12)',
    backgroundColor: colors.surface2,
  },
  morePending: {
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderColor: 'transparent',
  },
  moreFocused: {borderColor: colors.primary, transform: [{scale: 1.07}]},
  moreText: {fontWeight: '600', textAlign: 'center'},
});
