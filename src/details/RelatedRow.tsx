// Footer row of the details pages (related_carousel.dart): two sources,
// CORRELATI (extra.related) and SIMILI (extra.similar), one shown at a time.
// With both, ↓ on a card switches to SIMILI and ↑ back to CORRELATI; the
// little arrows by the title say which way is available.

import React, {memo, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {View} from 'react-native';
import {Text} from '../components/Text';
import {TVFocusGuideView, useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {useFocusGate} from '../core/focus';
import {captionBlock, CarouselRow} from '../home/CarouselRow';
import type {HomeLayout} from '../home/layout';
import type {CardModel} from '../home/model';
import {colors, px, scaledStyles} from '../theme';
import {languageBadges} from '../core/language';
import {RelatedEntry, relLabel} from './format';

export function relatedCards(pluginId: string, entries: RelatedEntry[]): CardModel[] {
  return entries.map(e => ({
    key: `rel:${pluginId}:${e.id}`,
    open: {pluginId, mediaId: e.id, mediaType: '', isDir: false, title: e.title},
    title: e.title,
    image: e.poster,
    overline: '',
    progress: 0,
    progressLabel: '',
    // Not `badge`: that one is the live card's big LIVE pill.
    badge: '',
    rel: relLabel(e.rel),
    langs: languageBadges(e.lang, e.subs),
    hero: {key: e.id, title: e.title, logo: '', year: 0, rating: 0, genres: [], plot: '', background: ''},
  }));
}

// The details pages re-render for their own state (the episode window on the
// series page moves on every step of a held ↓); the row's own props do not
// change with it, so it keeps its cards instead of redrawing them.
export const RelatedRow = memo(function RelatedRow({
  pluginId,
  lists,
  L,
  height,
  hPad,
  onOpen,
  covered,
  refocus = 0,
  onExitUp,
}: {
  /** ↑ out of the row (from CORRELATI, or the only list): back where the
   * user came down from — the episode list — instead of the nearest view. */
  onExitUp?: () => void;
  /** A new token puts focus back on the last focused card (popup closed). */
  refocus?: number;
  /** Something is over the page (popup, player). */
  covered: boolean;
  pluginId: string;
  lists: {related: RelatedEntry[]; similar: RelatedEntry[]};
  /** Home layout; the row resizes the posters to fit `height`. */
  L: HomeLayout;
  /** The height the page leaves the row (header, cards, titles). */
  height: number;
  hPad: number;
  onOpen: (card: CardModel) => void;
}) {
  const both = lists.related.length > 0 && lists.similar.length > 0;
  const [idx, setIdx] = useState(lists.related.length ? 0 : 1);
  const [switched, setSwitched] = useState(false);
  // While CORRELATI ⇄ SIMILI swaps rows, the guide's autoFocus is off: it
  // sent focus back to the card it remembered, which had just unmounted, and
  // focus was lost (no way back into the row either). On again once the new
  // row has focus.
  const [swapping, setSwapping] = useState(false);
  const active = idx === 0 ? lists.related : lists.similar;
  const cards = useMemo(() => relatedCards(pluginId, active), [pluginId, active]);
  // Sized from the room the page leaves: the header, the posters with the
  // 20% the row keeps for a focused card, two title lines and a margin at
  // the bottom. Given a card height instead, the row came out taller than
  // its space and the titles ran off the bottom of the screen; titles and
  // header were also bigger than the home's.
  const captionFs = Math.min(22, Math.max(12, L.H * (15 / 1080)));
  const headerFs = Math.min(34, Math.max(18, L.H * (26 / 1080)));
  const rowL = useMemo(() => {
    const headerH = headerFs * 1.3 + px(8);
    const bottom = L.H * (28 / 1080);
    const posterH = Math.max(1, (height - headerH - bottom - captionBlock(captionFs)) / 1.2);
    return {...L, hPad, posterH, posterW: posterH / 1.5, gap: L.gap * 0.8};
  }, [L, height, hPad, captionFs, headerFs]);

  // Whether a card of this row has focus, from the cards' own focus/blur.
  const inRow = useRef(false);
  // The ↓ that brings focus into the row can reach this handler after the
  // card's focus event, and then switched straight to SIMILI.
  const enteredAt = useRef(0);
  const lastIndex = useRef(0);
  const focusRequest = useMemo(() => (refocus ? {index: lastIndex.current, token: refocus} : null), [refocus]);
  const gate = useFocusGate(covered);
  // A closed popup hands focus back to the card while the gate still holds
  // focus events off, so the row never heard it had focus again: ↑ was
  // then ignored (the guide traps it) and focus sat stuck on the card.
  useEffect(() => {
    if (refocus) {
      inRow.current = true;
      enteredAt.current = 0;
    }
  }, [refocus]);
  // Fallback if the new row never reports focus.
  useEffect(() => {
    if (!swapping) {
      return;
    }
    const t = setTimeout(() => setSwapping(false), 800);
    return () => clearTimeout(t);
  }, [swapping]);
  // Registered once: kepler re-subscribes the native listener whenever the
  // handler identity changes (as in PlayerScreen).
  const keyHandler = useRef<Parameters<typeof useTVEventHandler>[0]>(() => {});
  keyHandler.current = evt => {
    if (!inRow.current || gate() || evt.eventKeyAction === 1 || Date.now() - enteredAt.current < ENTRY_KEY_MS) {
      return;
    }
    if (evt.eventType === 'up' && (idx === 0 || !both) && onExitUp) {
      onExitUp();
      return;
    }
    if (!both) {
      return;
    }
    if (evt.eventType === 'down' && idx === 0) {
      setSwapping(true);
      setIdx(1);
      setSwitched(true);
    } else if (evt.eventType === 'up' && idx === 1) {
      setSwapping(true);
      setIdx(0);
      setSwitched(true);
    }
  };
  useTVEventHandler(useCallback(evt => keyHandler.current(evt), []));

  if (!cards.length) {
    return null;
  }
  return (
    // ↓ never leaves the row; on SIMILI ↑ stays too (it switches back).
    // autoFocus: a ↓ from the buttons above reaches the row even when no
    // card sits straight under them.
    <TVFocusGuideView autoFocus={!swapping} trapFocusDown trapFocusUp={idx === 1 || !!onExitUp}>
      <View style={[styles.header, {paddingHorizontal: hPad}]}>
        <Text style={[styles.title, {fontSize: headerFs}]}>{idx === 0 ? 'Correlati' : 'Simili'}</Text>
        {both ? (
          <View style={styles.arrows}>
            <Text style={[styles.arrow, idx > 0 && styles.arrowOn]}>▲</Text>
            <Text style={[styles.arrow, idx < 1 && styles.arrowOn]}>▼</Text>
          </View>
        ) : null}
      </View>
      <CarouselRow
        key={idx}
        cards={cards}
        variant="poster"
        L={rowL}
        isInactive={gate}
        takeFocus={switched}
        captionFs={captionFs}
        focusRequest={focusRequest}
        onFocusCard={i => {
          if (!inRow.current) {
            enteredAt.current = Date.now();
          }
          inRow.current = true;
          if (swapping) {
            setSwapping(false);
          }
          lastIndex.current = i;
        }}
        onBlurCard={() => {
          inRow.current = false;
        }}
        onPressCard={i => cards[i] && onOpen(cards[i])}
      />
    </TVFocusGuideView>
  );
});

/** A ↑/↓ this soon after focus came into the row is the one that brought it. */
const ENTRY_KEY_MS = 150;

const styles = scaledStyles({
  header: {flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8},
  title: {color: colors.textHigh, fontWeight: '700', letterSpacing: 0.5},
  arrows: {alignItems: 'center'},
  arrow: {color: 'rgba(255,255,255,0.24)', fontSize: 16, lineHeight: 18},
  arrowOn: {color: 'rgba(255,255,255,0.54)'},
});
