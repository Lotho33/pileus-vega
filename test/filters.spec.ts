import {optionLabel, panelMove, rangeState, rangeValue, setFilter, toggleMulti} from '../src/search/filters';
import type {SearchFilter} from '../src/gen/media';

const year: SearchFilter = {
  id: 'year',
  label: 'Anno',
  type: 'range',
  options: [
    {id: 'min', label: '1950'},
    {id: 'max', label: '2025'},
  ],
};
const genre: SearchFilter = {
  id: 'genre',
  label: 'Genere',
  type: 'multiselect',
  options: [
    {id: 'a', label: 'Azione'},
    {id: 'c', label: 'Commedia'},
  ],
};

describe('filters', () => {
  it('drops a key set to empty', () => {
    expect(setFilter({x: '1', y: '2'}, 'x', '')).toEqual({y: '2'});
    expect(setFilter({}, 'x', 'v')).toEqual({x: 'v'});
  });

  it('toggles multiselect ids', () => {
    expect(toggleMulti('', 'a')).toBe('a');
    expect(toggleMulti('a', 'c')).toBe('a,c');
    expect(toggleMulti('a,c', 'a')).toBe('c');
  });

  it('reads and writes ranges, full span meaning no constraint', () => {
    const r = rangeState(year, '2000..');
    expect([r.min, r.max, r.lo, r.hi]).toEqual([1950, 2025, 2000, 2025]);
    expect(rangeState(year, '2010')).toMatchObject({lo: 2010, hi: 2010});
    expect(rangeValue(r, 2001, 2025)).toBe('2001..2025');
    expect(rangeValue(r, 1950, 2025)).toBe('');
    expect(rangeValue(r, 1900, 2030)).toBe('');
  });

  it('labels active values', () => {
    expect(optionLabel(genre, 'a,c')).toBe('Azione, Commedia');
    expect(optionLabel(year, '2000..2010')).toBe('2000–2010');
    expect(optionLabel(year, '2010..2010')).toBe('2010');
    expect(optionLabel({id: 'b', label: 'B', type: 'bool', options: []}, 'true')).toBe('Sì');
  });
});

describe('filter panel D-pad', () => {
  // genres (5 chips), an unknown type (no controls), year range, type (3 chips)
  const sections = [5, 0, 4, 3];

  it('↓/↑ go filter to filter, on its first control', () => {
    expect(panelMove(sections, false, {row: -1, col: 0}, 'down')).toEqual({row: 0, col: 0});
    expect(panelMove(sections, false, {row: 0, col: 3}, 'down')).toEqual({row: 2, col: 0});
    expect(panelMove(sections, false, {row: 3, col: 2}, 'up')).toEqual({row: 2, col: 0});
    expect(panelMove(sections, false, {row: 0, col: 4}, 'up')).toEqual({row: -1, col: 0});
    expect(panelMove(sections, false, {row: -1, col: 0}, 'up')).toBeNull();
  });

  it('off the bottom: "Rimuovi filtri" when there is one, else the close button', () => {
    expect(panelMove(sections, true, {row: 3, col: 1}, 'down')).toEqual({row: 4, col: 0});
    expect(panelMove(sections, false, {row: 3, col: 1}, 'down')).toEqual({row: -1, col: 0});
    expect(panelMove(sections, true, {row: 4, col: 0}, 'up')).toEqual({row: 3, col: 0});
    expect(panelMove(sections, true, {row: 4, col: 0}, 'down')).toBeNull();
  });

  it('←/→ stay inside one filter', () => {
    expect(panelMove(sections, false, {row: 0, col: 0}, 'right')).toEqual({row: 0, col: 1});
    expect(panelMove(sections, false, {row: 0, col: 4}, 'right')).toBeNull();
    expect(panelMove(sections, false, {row: 0, col: 0}, 'left')).toBeNull();
    expect(panelMove(sections, false, {row: -1, col: 0}, 'left')).toBeNull();
  });
});
