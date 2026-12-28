// Regression (audit: "PosterGrid ri-renderizza tutte le card a ogni re-render
// del genitore"): PosterGrid ricostruisce `rows` a ogni render e passa a
// PosterCard (memo) un `ref`, un `onFocus`, un `onPress` e un `onLongPress`
// inline, ogni volta nuovi: il memo non tiene mai e tutte le card si
// ri-renderizzano (posterSrc(), quindi la base64 dell'URL proxato, e il
// gradient/zoom della carta). Su MyListScreen tornare dai dettagli rende due
// volte l'intera griglia (covered true→false, poi il token del refocus).

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {PosterGrid} from '../src/home/PosterGrid';
import type {CardModel} from '../src/home/model';

// Every posterSrc() call is one render of a card that asks for it.
const mockRenders: string[] = [];
jest.mock('../src/core/images', () => {
  const actual = jest.requireActual('../src/core/images');
  return {
    ...actual,
    __esModule: true,
    posterSrc: (upstream: string, widthDp: number, proxy?: boolean) => {
      mockRenders.push(String(upstream));
      return actual.posterSrc(upstream, widthDp, proxy);
    },
    cardPosterSrc: (upstream: string, widthDp: number) => {
      mockRenders.push(String(upstream));
      return actual.cardPosterSrc(upstream, widthDp);
    },
  };
});

const CARDS: CardModel[] = Array.from({length: 28}, (_, i) => ({
  key: `k${i}`,
  open: {pluginId: 'p', mediaId: `m${i}`, mediaType: 'movie', isDir: false, title: `Film ${i}`, view: 'details'},
  title: `Film ${i}`,
  image: `https://example.invalid/p${i}.png`,
  overline: '',
  progress: 0,
  progressLabel: '',
  badge: '',
  hero: {key: `k${i}`, title: `Film ${i}`, logo: '', year: 0, rating: 0, genres: [], plot: '', background: ''},
}));

/** The grid as MyListScreen renders it: same values, fresh closures. */
function grid(token: number) {
  return (
    <PosterGrid
      cards={CARDS}
      W={1920}
      H={1080}
      hPad={0}
      listH={900}
      focus={{index: 0, token}}
      onFocusItem={(_i: number) => {}}
      onPressItem={(_i: number) => {}}
      onLongPressItem={(_i: number) => {}}
    />
  );
}

describe('un re-render del genitore non ri-renderizza le card della griglia', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;

  beforeEach(() => {
    mockRenders.length = 0;
  });

  afterEach(() => {
    act(() => r?.unmount());
    r = null;
  });

  it('props invariati: nessuna card si ri-renderizza', () => {
    act(() => {
      r = TestRenderer.create(grid(1));
    });
    const base = mockRenders.length;
    // 28 card montate, una sola volta.
    expect(base).toBe(28);
    // Il genitore si renderizza di nuovo con gli stessi valori (le closures
    // sono nuove, come succede a ogni render di MyListScreen).
    act(() => r!.update(grid(1)));
    act(() => r!.update(grid(1)));
    expect(mockRenders.length).toBe(base);
  });

  it('il refocus (token nuovo) non ri-renderizza le card in una griglia invariata', () => {
    act(() => {
      r = TestRenderer.create(grid(1));
    });
    const base = mockRenders.length;
    act(() => r!.update(grid(2)));
    // Il focus si sposta, ma le card sono le stesse: il memo deve tenere.
    expect(mockRenders.length).toBe(base);
  });
});
