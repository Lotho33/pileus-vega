jest.mock('../src/core/api', () => ({mycelium: {creds: {profileId: 'a'}}}));

import {mycelium} from '../src/core/api';
import {ShortCache} from '../src/core/shortCache';

describe('ShortCache', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    (mycelium.creds as any).profileId = 'a';
  });

  it('serves an entry for a few minutes, then forgets it', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
    const c = new ShortCache<number>(4);
    c.set('p', 's', 0);
    expect(c.get('p', 's')).toBe(0);
    now.mockReturnValue(1000 + 5 * 60_000);
    expect(c.get('p', 's')).toBeUndefined();
  });

  it('drops the oldest past its size, and a rewrite counts as new', () => {
    const c = new ShortCache<number>(2);
    c.set('p', 'x', 1);
    c.set('p', 'y', 2);
    c.set('p', 'x', 3);
    c.set('p', 'z', 4);
    expect([c.get('p', 'x'), c.get('p', 'y'), c.get('p', 'z')]).toEqual([3, undefined, 4]);
  });

  it('keeps profiles apart', () => {
    const c = new ShortCache<number>(4);
    c.set('p', 's', 1);
    (mycelium.creds as any).profileId = 'b';
    expect(c.get('p', 's')).toBeUndefined();
  });
});
