// Poster grid (pileus-player _PosterGridView / MediaCatalogCard): fixed
// columns, the title on two lines under each poster. The cell height
// includes those lines (MediaCatalogCard.cellHeight), not a bare 2:3, so
// rows never overlap the titles. The focused row stays about a third of the
// way down; the list scrolls by whole rows.

import React, {memo, useCallback, useEffect, useMemo, useRef} from 'react';
import {FlatList, View} from 'react-native';
import {focusSoon} from '../core/focus';
import {scaledStyles} from '../theme';
import {PosterCard} from './Cards';
import {captionBlock} from './CarouselRow';
import {captionFont} from './layout';
import type {CardModel} from './model';

const CARD_W = 200 / 1920;
const CARD_GAP = 20 / 1920;

export interface GridGeometry {
  cols: number;
  cardW: number;
  cardH: number;
  gap: number;
  captionFs: number;
  rowH: number;
}

/** Whole pixels: the list scrolls by multiples of these. */
export function gridGeometry(W: number, H: number, hPad: number): GridGeometry {
  const avail = W - hPad * 2;
  const gap = Math.round(W * CARD_GAP);
  const cols = Math.max(2, Math.min(10, Math.floor(avail / (W * CARD_W + gap))));
  const cardW = Math.floor((avail - gap * (cols - 1)) / cols);
  const cardH = Math.round(cardW * 1.5);
  const captionFs = captionFont(H);
  const rowH = Math.round(cardH + captionBlock(captionFs) + gap);
  return {cols, cardW, cardH, gap, captionFs, rowH};
}

export function PosterGrid({
  cards,
  W,
  H,
  hPad,
  listH,
  startAt = 0,
  focus,
  onFocusItem,
  onPressItem,
  onLongPressItem,
}: {
  cards: CardModel[];
  W: number;
  H: number;
  hPad: number;
  /** Height of the list's viewport (where "a third of the way" falls). */
  listH: number;
  /** The item focused first (and scrolled to before it is). */
  startAt?: number;
  /** A new token focuses `index` (e.g. back from a page on top). */
  focus: {index: number; token: number} | null;
  onFocusItem?: (index: number) => void;
  onPressItem: (index: number) => void;
  onLongPressItem?: (index: number) => void;
}) {
  const g = useMemo(() => gridGeometry(W, H, hPad), [W, H, hPad]);
  const list = useRef<FlatList<CardModel[]>>(null);
  const refs = useRef(new Map<number, View>());
  // The same cards in the same columns keep their rows: rebuilding them per
  // render gave the list a new `data` and the row a new body every time the
  // grid re-rendered, which put every card in it back to work.
  const rows = useMemo(() => {
    const out: CardModel[][] = [];
    for (let i = 0; i < cards.length; i += g.cols) {
      out.push(cards.slice(i, i + g.cols));
    }
    return out;
  }, [cards, g.cols]);
  const scrollTo = useCallback(
    (line: number, animated: boolean) =>
      list.current?.scrollToOffset({offset: Math.max(0, line * g.rowH - listH * 0.3), animated}),
    [g.rowH, listH],
  );
  // The row is memoized, so what it holds has to keep its identity: the
  // handlers are read through a ref, never captured per render.
  const cb = useRef({onFocusItem, onPressItem, onLongPressItem, scrollTo});
  cb.current = {onFocusItem, onPressItem, onLongPressItem, scrollTo};
  const api = useMemo(
    () => ({
      focus: (index: number, line: number) => {
        cb.current.onFocusItem?.(index);
        cb.current.scrollTo(line, true);
      },
      press: (index: number) => cb.current.onPressItem(index),
      long: (index: number) => cb.current.onLongPressItem?.(index),
    }),
    [],
  );

  const initialLine = Math.floor(startAt / g.cols);
  useEffect(() => {
    if (initialLine > 0) {
      scrollTo(initialLine, false);
    }
    // Once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!focus) {
      return;
    }
    scrollTo(Math.floor(focus.index / g.cols), false);
    return focusSoon(() => refs.current.get(focus.index) ?? refs.current.get(0));
    // Only a new request moves focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.token]);

  return (
    <FlatList
      ref={list}
      data={rows}
      keyExtractor={r => r[0].key}
      getItemLayout={(_, index) => ({length: g.rowH, offset: g.rowH * index, index})}
      scrollEnabled={false}
      // A window of rows starting where the remembered one is: initialNumToRender
      // counts rows from index 0, so on its own it mounted (initialLine + 3) * cols
      // cards on the first frame of a folder reopened deep in (getItemLayout is
      // already there, as in the episode list).
      // Four rows fill the screen; from the row above the remembered one, which
      // stays in view (scrollTo leaves the focused row a third of the way down).
      initialNumToRender={4}
      initialScrollIndex={initialLine > 1 ? Math.min(initialLine, rows.length) - 1 : undefined}
      contentContainerStyle={[styles.content, {paddingHorizontal: hPad, paddingTop: g.cardH * 0.08}]}
      maxToRenderPerBatch={3}
      updateCellsBatchingPeriod={50}
      windowSize={5}
      renderItem={({item: row, index: line}) => (
        <GridRow
          row={row}
          line={line}
          start={line * g.cols}
          g={g}
          startAt={startAt}
          long={!!onLongPressItem}
          refs={refs}
          api={api}
        />
      )}
    />
  );
}

/** What a card in a row asks the grid for (stable identities, see PosterGrid). */
interface GridRowApi {
  focus: (index: number, line: number) => void;
  press: (index: number) => void;
  long: (index: number) => void;
}

/**
 * One row of the grid, memoized: the grid re-renders when the focus is asked
 * for again or when a page on top goes away, and rebuilding its cards for that
 * (a ref and four handlers per render defeat `memo(PosterCard)`) put all of
 * them back to work for a look that had not changed.
 */
const GridRow = memo(function GridRow({
  row,
  line,
  start,
  g,
  startAt,
  long,
  refs,
  api,
}: {
  row: CardModel[];
  /** Which row of the list this is. */
  line: number;
  /** Index of the row's first card. */
  start: number;
  g: GridGeometry;
  /** The card that takes the focus first. */
  startAt: number;
  /** The caller wants the card menu on a long press. */
  long: boolean;
  refs: {current: Map<number, View>};
  api: GridRowApi;
}) {
  return (
    <View style={[styles.row, {height: g.rowH, gap: g.gap}]}>
      {row.map((card, c) => {
        const i = start + c;
        return (
          <PosterCard
            key={card.key}
            ref={(v: View | null) => {
              if (v) {
                refs.current.set(i, v);
              } else {
                refs.current.delete(i);
              }
            }}
            card={card}
            width={g.cardW}
            height={g.cardH}
            captionFs={g.captionFs}
            preferred={i === startAt}
            onFocus={() => api.focus(i, line)}
            onPress={() => api.press(i)}
            onLongPress={long ? () => api.long(i) : undefined}
          />
        );
      })}
    </View>
  );
});

const styles = scaledStyles({
  content: {paddingBottom: 24},
  row: {flexDirection: 'row', alignItems: 'flex-start'},
});
