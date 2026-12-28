// One home row. Focus moves across the cards on screen and the row only
// slides when it nears an edge (one card kept in view past the focused one),
// as on Android TV / Prime: most presses move just the focus, not the whole
// row. (pileus-player's fixed carousel pins the focused card in the first
// slot instead; on the Fire TV sliding the row on every press was the
// least smooth thing in the home.) Sizes are whole
// pixels: with fractional ones the native layout rounds each cell while the
// scroll offset doesn't, and the cards crept off their slots step by step.
//
// ←/→ inside the row are handled here, not by the native focus engine: each
// card sits in a focus guide that traps horizontal moves, and the row steps
// to the neighbour itself. The native engine picks "the nearest view in that
// direction" from on-screen geometry — while the row was still sliding, or
// with the next cell not mounted yet, a held arrow skipped cards or landed
// at the end of the row. Held, the row steps at a fixed pace (holdStepMs),
// each step gliding and waiting for the previous glide, so they never pile up.
//
// Focus the native engine hands the row by itself is redirected (aimFocus):
// coming down from a button it picks the card nearest on screen, and when
// the previous row unmounts it reassigns focus to whatever card sits under
// the old one — both landed mid-row, and the row then slid there.

import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {Animated, Easing, Image, Pressable, View} from 'react-native';
import {RowStrip, useRowGlide} from './rowGlide';
import {holdStepMs} from './rowGlideMath';
import {motionOn} from '../core/motion';
import {lowPowerUi} from '../core/lowPower';
import {FocusTint, useFocusScale} from '../components/Motion';
import {Text} from '../components/Text';
import {TVFocusGuideView, useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {Icon} from '../components/Icon';
import {focusSoon, requestFocus, SETTLE_MS} from '../core/focus';
import {fillsAtOnce, LOAD_AHEAD_HELD_ITEMS, LOAD_AHEAD_ITEMS, shouldLoadMore} from '../core/paging';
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
  /** `slid`: the row is gliding to show it (heavy work best waits). */
  onFocusCard: (index: number, held: boolean, slid: boolean) => void;
  /** ←/→ released after holding: focus rests on `index`. */
  /** `afterMs`: the row is still moving for this long (its brake). */
  onSettle?: (index: number, afterMs: number) => void;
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
  /**
   * Built ahead, off screen (useKeptRows): deaf to keys, until it's the row
   * on screen. It then starts from its first card, as a new row does.
   */
  asleep?: boolean;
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
  // Grows and lights up like a card (eased), instead of snapping.
  const zoom = useFocusScale(focused, 1.07);
  return (
    <Animated.View collapsable={false} style={{transform: [{scale: zoom}]}}>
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
        style={[styles.more, {width, height}, !failed && styles.morePending]}>
        <FocusTint on={focused} inset={px(3)} style={styles.moreFocused} />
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
    </Animated.View>
  );
});

/** Held: how far (in cards) the row may trail or lead the focus before
 *  the continuous glide is re-paced. */
const HOLD_BEHIND_MAX = 1.6;
const HOLD_AHEAD_MAX = 0.6;
/** The pace of a held step, from the time between two steps, goes at most
 *  this much over the row's own (holdStepMs). */
const HOLD_PACE_SLACK_MS = 110;
/** The remote's repeat on the Fire TV (measured). */
const HOLD_PACE_TYPICAL_MS = 200;
/** The last held glide easing to a stop on release, at most this long. */
const HOLD_STOP_MAX_MS = 520;
/** On release the row stops at a card boundary at least this far ahead (cards). */
const HOLD_STOP_MIN = 0.33;
/** A row held to its end eases out over this last part of a card. */
const HOLD_END_EASE = 0.6;
/** A held glide from rest speeds up over this part of a card. */
const HOLD_START_EASE = 0.5;
/** One step's glide (fixed_carousel.dart: 260 ms, easeOutCubic). */
const GLIDE_MS = 260;
/** Rows mounting this close together are being skipped through. */
const RAPID_ROWS_MS = 450;
let lastRowMount = 0;
/** Cards kept in view beyond the focused one before the row slides. */
const EDGE_MARGIN = 1;
/** Cards drawn past each end of the view. */
const WINDOW_BUFFER = 3;
/** A new row's off-screen cards mount this long after it (see `grown`). */
const GROW_AFTER_MS = 400;
/** A new row waits at most this long for its covers. */
const REVEAL_CAP_MS = 1000;
/** Covers in by then (cached): the row shows at once, no fade. */
const INSTANT_REVEAL_MS = 120;
const REVEAL_FADE_MS = 220;
/** A side-nav highlight outlives the nav by this much at most. */
const HIGHLIGHT_HANDOVER_MS = 600;

export function CarouselRow(p: Props) {
  const refs = useRef(new Map<number, View>());
  const w = Math.round(p.variant === 'live' ? p.L.liveW : p.variant === 'landscape' ? p.L.landscapeW : p.L.posterW);
  const h = Math.round(p.variant === 'live' ? p.L.liveH : p.L.posterH);
  const stride = (p.ranked ? rankedSlotWidth(w) : w) + Math.round(p.L.gap);
  const holdStep = holdStepMs(stride, p.L.W);
  const rowH = Math.round(h * 1.2 + (p.captionFs ? captionBlock(p.captionFs) : 0));
  const hPad = Math.round(p.L.hPad);
  // Slots: the cards plus the load-more card; whole cards that fit.
  const slots = p.cards.length + (p.loadMore ? 1 : 0);
  const fit = Math.max(1, Math.floor((p.L.W - p.L.hPad * 2 + p.L.gap) / stride));
  // No state here: a re-render of every cell on each step made the first
  // card's hasTVPreferredFocus pull focus back to it.
  // No scroll view (fixed_carousel.dart's way): the cards in view and a
  // few either side are laid out at their place on one strip, and one
  // animated offset moves the strip — eased on a press, set at once while
  // a key is held. A native scroll plus an animated offset on top of it
  // landed on different frames and the row flickered by a card; a scroll
  // view also clipped the card leaving the screen and the focus zoom.
  const offset = useRef(0);
  // The strip's motion (rowGlide.tsx: Animated on the native driver).
  const glider = useRowGlide({
    behindMax: HOLD_BEHIND_MAX,
    aheadMax: HOLD_AHEAD_MAX,
    endEase: stride * HOLD_END_EASE,
    startEase: stride * HOLD_START_EASE,
    stopMinMs: 120,
    stopMaxMs: HOLD_STOP_MAX_MS,
  });
  // A single press while the row is still gliding doesn't start a second
  // glide over the first (two overlapping slides looked broken): it waits
  // for the glide to end. Only the latest one is kept. A held key isn't
  // affected (its steps jump).
  const gliding = useRef(false);
  const queued = useRef<(() => void) | null>(null);
  // The cells drawn (first index of the window): a store read only by
  // RowCells, not this component's state — re-rendering the sliding strip
  // while its native glide runs drew it for a frame where JS last knew it
  // (Vega), a hitch each time cells mounted.
  const [winStore] = useState(() => numberStore(0));
  const setWin = winStore.set;
  const winRef = {
    get current() {
      return winStore.get();
    },
  };

  // A new row comes in whole: it stays (nearly) transparent until the
  // covers in view are in, then fades in — not dark tiles filling in one
  // by one. Already cached (the usual case going back to a row), it shows
  // at once. Never longer than REVEAL_CAP_MS. 0.01, not 0: the row takes
  // the focus while it waits, and Vega skips views at opacity 0.
  // Not while rows go by under a held ↑/↓ (one mounting right after the
  // other): each would sit blank waiting for covers nobody stops to see.
  const quick = useRef<boolean | null>(null);
  const asleep = !!p.asleep;
  if (quick.current === null && asleep) {
    quick.current = true;
  } else if (quick.current === null) {
    // On mount only (re-renders on each step mustn't count).
    quick.current = Date.now() - lastRowMount < RAPID_ROWS_MS;
    lastRowMount = Date.now();
  }
  // Hardware modesto too (it costs nothing): the row still waits for its
  // covers, then shows at once instead of fading in.
  const reveals = (motionOn('rowReveal') || lowPowerUi()) && !quick.current;
  // ↑/↓ until the new row is on screen (rendered and committed).
  useEffect(() => {
    if (!asleep) {
      perf.end('row build');
    }
  }, [asleep]);
  // A new row mounts only the cards in view; the ones off to the right
  // (WINDOW_BUFFER) follow a moment later, or on the first ←/→. Building
  // the row was ~100 ms of the ↑/↓ press, a third of it for unseen cards.
  const [grown, setGrown] = useState(false);
  useEffect(() => {
    if (grown || asleep) {
      return;
    }
    const t = setTimeout(() => setGrown(true), GROW_AFTER_MS);
    return () => clearTimeout(t);
  }, [grown, asleep]);
  const shown = useRef(new Animated.Value(reveals ? 0.01 : 1)).current;
  const waiting = useRef<Set<number> | null>(null);
  if (waiting.current === null) {
    waiting.current = new Set(Array.from({length: Math.min(fit + 1, p.cards.length)}, (_, i) => i));
  }
  const born = useRef(Date.now());
  const revealed = useRef(!reveals);
  const revealRow = useRef(() => {
    if (revealed.current) {
      return;
    }
    revealed.current = true;
    if (Date.now() - born.current < INSTANT_REVEAL_MS || !motionOn('rowReveal')) {
      shown.setValue(1);
      return;
    }
    Animated.timing(shown, {
      toValue: 1,
      duration: REVEAL_FADE_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }).current;
  useEffect(() => {
    if (!waiting.current?.size) {
      revealRow();
      return;
    }
    const t = setTimeout(revealRow, REVEAL_CAP_MS);
    return () => clearTimeout(t);
  }, [revealRow]);
  // ── Held ←/→ ─────────────────────────────────────────────────────────
  // While held the row runs on its own towards its end at the steps' pace
  // (rowGlide: re-paced only if it drifts from the focus); the steps only
  // move focus. On release it brakes from where it really is, at its own
  // speed, to a card boundary.
  const rowEnd = (dir: number) => (dir > 0 ? -stride * Math.max(0, slots - fit) : 0);
  /** Released: the brake's length in ms (0: already still), or -1 if not gliding. */
  const holdRelease = (): number => {
    let brake = -1;
    glider.release(
      {
        stride,
        fit,
        margin: Math.min(EDGE_MARGIN, Math.floor((fit - 1) / 2)),
        slots,
        focus: current.current,
        minAhead: HOLD_STOP_MIN,
      },
      (f, ms) => {
        offset.current = stride * f;
        gliding.current = true;
        brake = ms;
      },
      () => {
        gliding.current = false;
        setWin(Math.round(offset.current / stride));
        const q = queued.current;
        queued.current = null;
        if (q) {
          q();
        }
      },
    );
    return brake;
  };

  const slideTo = (i: number, animated: boolean, ms = GLIDE_MS, held = false): boolean => {
    // The first card in view moves only when `i` gets within EDGE_MARGIN
    // cards of either edge.
    const first = Math.round(offset.current / stride);
    const margin = Math.min(EDGE_MARGIN, Math.floor((fit - 1) / 2));
    let f = first;
    if (i < first + margin) {
      f = i - margin;
    } else if (i > first + fit - 1 - margin) {
      f = i - fit + 1 + margin;
    }
    f = Math.max(0, Math.min(f, slots - fit));
    const to = stride * f;
    if (to === offset.current) {
      return gliding.current;
    }
    if (held && animated && motionOn('carouselGlide')) {
      const dir = to > offset.current ? 1 : -1;
      offset.current = to;
      // One new cell per step (three every third step stalled the JS
      // thread ~230 ms on the Fire TV).
      if (f !== winRef.current) {
        setWin(f);
      }
      gliding.current = true;
      // ms: the steps' pace, the time one card takes.
      glider.hold(dir, rowEnd(dir), stride / ms, -to, stride, () => {
        gliding.current = false;
      });
      return true;
    }
    offset.current = to;
    if (!animated || !motionOn('carouselGlide')) {
      gliding.current = false;
      setWin(f);
      glider.jump(-to);
      return false;
    }
    // The cells already drawn cover a step either way (WINDOW_BUFFER):
    // the new ones mount once the glide is over, not during it (each brings
    // a cover to decode, and that cost frames right at the edge).
    if (Math.abs(f - winRef.current) > WINDOW_BUFFER - 1) {
      setWin(f);
    }
    gliding.current = true;
    glider.slide(-to, ms, () => {
      gliding.current = false;
      // Held, the cells catch up on release (or when the buffer runs out),
      // not after every step.
      if ((holding.current?.steps ?? 0) < 2) {
        setWin(Math.round(offset.current / stride));
      }
      // A press made during the glide runs now, from where the row is.
      const q = queued.current;
      queued.current = null;
      if (q) {
        q();
      }
    });
    return true;
  };

  // ── Where focus has to land ──────────────────────────────────────────
  // The card a step or a placement aimed at; with none, focus coming in
  // from outside goes to the card the row is showing (current, below).
  const current = useRef(0);
  // Which card looks focused (Cards' `lit`): moved on the key press itself.
  const [lit] = useState(litStore);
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
  const mountToken = useRef(req?.token);
  useEffect(() => {
    if (!req || req.token === mountToken.current) {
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
      // Still held: the row was waiting at its end; it glides on (speeding
      // up from rest) as the next steps go. Not held: one slide to the
      // first new card. Moving it in one jump was the hitch of a page
      // that came in late.
      if (isHeld() && inRow.current && !p.isInactive()) {
        const h = holding.current;
        if (h) {
          h.last = Date.now();
        }
        stepTo(old, true, Math.max(holdStep, HOLD_PACE_TYPICAL_MS), true);
        return;
      }
      slideTo(old, inRow.current && !p.isInactive());
      aimAt(old);
      return focusSoon(() => refs.current.get(old));
    }
    // Shorter (a live row reloaded with fewer events) under a focused card
    // that no longer exists: its cell unmounts and the native engine would
    // pick something at random. Land on the last card instead.
    // Not gated on inRow: the vanishing cell's blur can arrive first.
    if (p.cards.length < old && !asleep && !p.isInactive() && current.current >= p.cards.length && p.cards.length > 0) {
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
  const holding = useRef<{dir: string; last: number; steps: number; seen?: number} | null>(null);
  const pending = useRef<{index: number; t0: number} | null>(null);
  const nodeAt = (i: number) => (i === p.cards.length ? moreRef.current : refs.current.get(i));
  const stepTo = (target: number, animated: boolean, ms = GLIDE_MS, held = false) => {
    lit.set(target);
    slideTo(target, animated, ms, held);
    aimAt(target);
    pending.current = {index: target, t0: Date.now()};
    if (!requestFocus(nodeAt(target))) {
      focusSoon(() => nodeAt(target));
    }
  };
  // Woken (its turn on screen) or put to sleep: in both cases back to the
  // first card, so it's drawn there well before it is next shown.
  const wasAsleep = useRef(asleep);
  useLayoutEffect(() => {
    if (wasAsleep.current === asleep) {
      return;
    }
    wasAsleep.current = asleep;
    holding.current = null;
    queued.current = null;
    pending.current = null;
    gliding.current = false;
    onTrailing.current = false;
    current.current = 0;
    if (offset.current !== 0) {
      offset.current = 0;
      glider.jump(0);
    }
    setWin(0);
    lit.set(-1);
    if (asleep) {
      inRow.current = false;
      return;
    }
    // Requests so far were for the row it replaced (see mountToken).
    mountToken.current = p.focusRequest?.token;
    if (!p.takeFocus) {
      return;
    }
    lit.set(0);
    aimAt(0);
    requestFocus(refs.current.get(0));
    return focusSoon(() => refs.current.get(0));
    // Only falling asleep or waking does this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asleep]);
  // Registered once: kepler re-subscribes the native listener whenever the
  // handler identity changes (as in PlayerScreen).
  const keyHandler = useRef<Parameters<typeof useTVEventHandler>[0]>(() => {});
  keyHandler.current = evt => {
    if (asleep || (evt.eventType !== 'left' && evt.eventType !== 'right')) {
      return;
    }
    if (evt.eventKeyAction === 1) {
      const h = holding.current;
      holding.current = null;
      // Released mid-glide: the rest of the way eases out to a card
      // boundary instead of the linear run stopping dead.
      if (h && h.steps > 1) {
        const brake = holdRelease();
        if (!gliding.current) {
          setWin(Math.round(offset.current / stride));
        }
        // The hero swaps once the row is still: its render and image
        // decode during the brake cost the brake frames.
        if (inRow.current) {
          p.onSettle?.(current.current, Math.max(0, brake));
        }
      }
      return;
    }
    perf.activity();
    if (!inRow.current || p.isInactive()) {
      return;
    }
    if (!grown) {
      setGrown(true);
    }
    const now = Date.now();
    const h = holding.current;
    const repeat = !!h && h.dir === evt.eventType;
    // The pace of the hold: the time since the last step (not since the
    // last raw repeat, which comes faster than the steps and made each
    // glide end before the next step: a stop between cards).
    // The first repeat comes after the remote's initial delay (~500 ms), not
    // at the hold's pace: the typical one there (measured: ~200 ms).
    const pace = !repeat
      ? 0
      : h.steps < 2
      ? Math.max(holdStep, HOLD_PACE_TYPICAL_MS)
      : Math.max(holdStep, Math.min(holdStep + HOLD_PACE_SLACK_MS, now - h.last));
    if (repeat) {
      h.seen = now;
    }
    // Held: one step per holdStep, each glide as long as the step.
    if (repeat && now - h.last < holdStep) {
      return;
    }
    holding.current = {dir: evt.eventType, last: now, steps: repeat ? h.steps + 1 : 1, seen: now};
    if (!repeat && gliding.current) {
      const dir = evt.eventType;
      queued.current = () => {
        const t = current.current + (dir === 'right' ? 1 : -1);
        if (t >= 0 && t < slots && inRow.current && !p.isInactive()) {
          stepTo(t, true);
        }
      };
      return;
    }
    queued.current = null;
    const target = current.current + (evt.eventType === 'right' ? 1 : -1);
    // ← on the first card is the host's (side nav, filters): the first
    // card's guide lets the native engine through on that side.
    if (target < 0 || target >= slots) {
      if (target < 0 && !repeat) {
        p.onLeftEdge?.();
      }
      return;
    }
    // Held: one card per step, at the steps' pace.
    stepTo(target, true, repeat ? pace : GLIDE_MS, repeat);
  };
  useTVEventHandler(useCallback(evt => keyHandler.current(evt), []));
  const isHeld = () => (holding.current?.steps ?? 0) > 1;
  const focused = (index: number) => {
    lit.set(index);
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
        undefined,
        isHeld() ? LOAD_AHEAD_HELD_ITEMS : LOAD_AHEAD_ITEMS,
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
    if (!more || asleep) {
      return;
    }
    const s = {count: p.cards.length, hasMore: true, loading: more.loading, failed: more.failed};
    if (fillsAtOnce(s, VISIBLE) || (settled.current && shouldLoadMore(s, current.current))) {
      more.onLoad();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.cards.length, more?.loading, more?.failed, !!more, asleep]);

  // What a card does on focus/blur/press, read through a ref so every cell
  // gets the same functions on every render: memo(CardCell) then skips the
  // cards a key press didn't touch. With fresh closures per render each key
  // redrew every visible card of every row (the Samsung web build showed it:
  // hundreds of views per press on a 2018 TV).
  const live = useRef<CellHandlers>(null as unknown as CellHandlers);
  live.current = {
    lit,
    image: index => {
      const w8 = waiting.current;
      if (w8?.delete(index) && w8.size === 0) {
        revealRow();
      }
    },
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
      const slid = slideTo(index, !held);
      onFocusCard(index, held, slid);
      maybeLoadMore(index);
    },
    blur: () => {
      inRow.current = false;
      // A step's own blur (the old card's) isn't leaving the row: the look
      // already moved to the target.
      const pend = pending.current;
      if (!pend || Date.now() - pend.t0 > AIM_MS) {
        lit.set(-1);
      }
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
    image: i => live.current.image(i),
    lit,
  }));

  const cellFor = (index: number) =>
    index < p.cards.length ? (
      <CardCell
        key={p.cards[index].key}
        Card={Card}
        item={p.cards[index]}
        index={index}
        left={hPad + index * stride}
        w={w}
        h={h}
        stride={stride}
        rowH={rowH}
        preferred={takeFocus && index === 0 && !settled.current}
        highlight={highlight && index === 0}
        captionFs={p.captionFs}
        ranked={!!p.ranked}
        trapVertical={!!p.trapVertical}
        longPress={!!p.onLongPressCard}
        api={cellApi}
      />
    ) : p.loadMore ? (
      <TVFocusGuideView
        key="more"
        style={[styles.cell, {left: hPad + index * stride, width: stride, height: rowH}]}
        trapFocusLeft
        trapFocusRight>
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
    ) : null;
  // The window drawn: from a few cards before the first in view to a few
  // past the last (the ones gliding in and out, and the next steps).
  const renderCells = (win: number) => {
    const from = Math.max(0, win - WINDOW_BUFFER);
    const to = Math.min(slots, win + fit + 1 + (grown ? WINDOW_BUFFER : 0));
    const cells: React.ReactNode[] = [];
    for (let i = from; i < to; i++) {
      cells.push(cellFor(i));
    }
    return cells;
  };

  return (
    <View style={[styles.wrap, {height: rowH}]}>
      <Animated.View
        collapsable={false}
        style={[styles.strip, {height: rowH, width: hPad * 2 + slots * stride, opacity: shown}]}>
        <RowStrip glide={glider} style={[styles.strip, {height: rowH, width: hPad * 2 + slots * stride}]}>
          <RowCells store={winStore} render={renderCells} />
        </RowStrip>
      </Animated.View>
    </View>
  );
}

/** A number some children read (useSyncExternalStore) without the owner re-rendering. */
function numberStore(initial: number) {
  let cur = initial;
  const subs = new Set<() => void>();
  return {
    get: () => cur,
    set: (v: number) => {
      if (v !== cur) {
        cur = v;
        subs.forEach(f => f());
      }
    },
    subscribe: (f: () => void) => {
      subs.add(f);
      return () => {
        subs.delete(f);
      };
    },
  };
}

/** The window of cells: re-renders on its own when the window moves. */
function RowCells({store, render}: {store: ReturnType<typeof numberStore>; render: (win: number) => React.ReactNode}) {
  const win = useSyncExternalStore(store.subscribe, store.get);
  return <>{render(win)}</>;
}

function litStore() {
  let cur = -1;
  const subs = new Set<() => void>();
  return {
    get: () => cur,
    set: (i: number) => {
      if (i !== cur) {
        cur = i;
        subs.forEach(f => f());
      }
    },
    subscribe: (f: () => void) => {
      subs.add(f);
      return () => {
        subs.delete(f);
      };
    },
  };
}
type LitStore = ReturnType<typeof litStore>;

interface CellHandlers {
  lit: LitStore;
  /** A card's picture is in (or failed / has none). */
  image: (index: number) => void;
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
  rowH,
  left,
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
  rowH: number;
  /** Its place on the strip. */
  left: number;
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
  const onImage = useCallback(() => api.image(index), [api, index]);
  // Only this card's own yes/no: a step re-renders the two cards it touches.
  const isLit = useSyncExternalStore(api.lit.subscribe, () => api.lit.get() === index);
  const card = (
    <Card
      ref={setRef}
      lit={isLit}
      onImage={onImage}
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
      style={[styles.cell, {left, width: stride, height: rowH}]}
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
  cell: {position: 'absolute', top: 0, justifyContent: 'center'},
  strip: {position: 'absolute', left: 0, top: 0},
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
  moreFocused: {borderRadius: 8, borderWidth: 3, borderColor: colors.primary},
  moreText: {fontWeight: '600', textAlign: 'center'},
});
