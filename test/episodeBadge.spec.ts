import {episodeBadge} from '../src/home/model';

describe('episode badge', () => {
  it('reads a season and an episode', () => {
    expect(episodeBadge(2, 5)).toBe('S2 · E5');
    expect(episodeBadge(0, 5)).toBe('E5');
    expect(episodeBadge(2, 0)).toBe('');
  });

  it("an anime numbered straight through: the block of 100 isn't a season", () => {
    expect(episodeBadge(4, 350)).toBe('Ep. 350');
    expect(episodeBadge(2, 101)).toBe('Ep. 101');
    expect(episodeBadge(1, 4)).toBe('S1 · E4');
    expect(episodeBadge(3, 350)).toBe('S3 · E350');
  });
});
