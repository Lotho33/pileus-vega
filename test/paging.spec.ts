import {fillsAtOnce, HOME_ROW_MAX_ITEMS, shouldLoadMore, showsMoreSlot} from '../src/core/paging';

describe('paging', () => {
  const s = {count: 20, hasMore: true, loading: false, failed: false};

  it('asks for the next page 12 cards from the end, once', () => {
    expect(shouldLoadMore(s, 7)).toBe(false);
    expect(shouldLoadMore(s, 8)).toBe(true);
    expect(shouldLoadMore(s, 20)).toBe(true); // the trailing slot itself
    expect(shouldLoadMore({...s, loading: true}, 19)).toBe(false);
  });

  it('a short row fills itself without waiting for focus', () => {
    expect(fillsAtOnce({...s, count: 6}, 7)).toBe(true);
    expect(fillsAtOnce({...s, count: 19}, 7)).toBe(false);
    expect(fillsAtOnce({...s, count: 6, loading: true}, 7)).toBe(false);
    expect(fillsAtOnce({...s, count: 6, failed: true}, 7)).toBe(false);
  });

  it('a failure waits for "Riprova"', () => {
    expect(shouldLoadMore({...s, failed: true}, 19)).toBe(false);
    expect(showsMoreSlot({...s, failed: true})).toBe(true);
  });

  it('home rows stop at the cap; the last page ends the row', () => {
    const full = {...s, count: HOME_ROW_MAX_ITEMS};
    expect(showsMoreSlot(full, HOME_ROW_MAX_ITEMS)).toBe(false);
    expect(shouldLoadMore(full, HOME_ROW_MAX_ITEMS - 1, HOME_ROW_MAX_ITEMS)).toBe(false);
    expect(showsMoreSlot({...s, hasMore: false})).toBe(false);
  });
});
