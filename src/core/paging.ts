// Rows that page by themselves (pileus-player's features/media/paging.dart):
// no "Carica altri" to press — the next page is asked for while focus is
// still a few cards from the end, so it's usually in before the user gets
// there. A failed request isn't retried by itself (that would loop): the
// row ends in "Riprova" instead.

/**
 * How many cards before the end of what's loaded the next page is asked for:
 * more than a screenful (7 cards), so the request starts about when the
 * user starts moving and the spinner card is rarely reached. 5 asked once
 * the end was already on screen.
 */
export const LOAD_AHEAD_ITEMS = 12;

/** A home row stops growing past this many cards; longer lists are for search. */
export const HOME_ROW_MAX_ITEMS = 60;

export interface PageState {
  count: number;
  hasMore: boolean;
  loading: boolean;
  failed: boolean;
}

/** The row still ends in a trailing slot: loading, "Riprova", or more to ask for. */
export const showsMoreSlot = (s: PageState, cap?: number) => s.hasMore && (cap === undefined || s.count < cap);

/** Focus reached card `index`: ask for the next page now? */
export const shouldLoadMore = (s: PageState, index: number, cap?: number, ahead = LOAD_AHEAD_ITEMS) =>
  showsMoreSlot(s, cap) && !s.loading && !s.failed && index >= s.count - ahead;

/**
 * With ←/→ held the focus covers ~5 cards a second: ask this far ahead
 * instead, so a slow page is in before the row reaches its end.
 */
export const LOAD_AHEAD_HELD_ITEMS = 2 * LOAD_AHEAD_ITEMS;

/**
 * A row this short shows its loading card from the start: fill it right away
 * instead of waiting for focus to come near the end.
 */
export const fillsAtOnce = (s: PageState, visible: number, cap?: number) =>
  showsMoreSlot(s, cap) && !s.loading && !s.failed && s.count < visible + LOAD_AHEAD_ITEMS;
