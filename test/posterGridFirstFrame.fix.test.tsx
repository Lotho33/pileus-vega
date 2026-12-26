// Regression (audit: "la griglia dei poster monta ~tutta la lista sul primo
// frame"): PosterGrid passa a FlatList `initialNumToRender={Math.max(4,
// initialLine + 3)}` senza `initialScrollIndex`. initialNumToRender conta le
// righe dall'indice 0, non da dove la lista viene scorrere: con `startAt`
// profondo (la posizione ricordata da BrowseScreen.lastFocus) il primo frame
// monta (initialLine + 3) * cols card, e cresce linearmente con la posizione
// salvata. Ogni card porta un Animated.Value, useFocusScale, useLowPower e un
// Image: su Vega e' il freeze che l'episodio branch di BrowseScreen aveva gia'
// eliminato (initialNumToRender={12} + initialScrollIndex).

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {PosterGrid, gridGeometry} from '../src/home/PosterGrid';
import type {CardModel} from '../src/home/model';

// Il conteggio vive nel modulo mockato: la factory di jest.mock e' hoisted
// sopra gli import, quindi una variabile del test non sarebbe ancora lì.
jest.mock('../src/home/Cards', () => {
  const actual = jest.requireActual('../src/home/Cards');
  const R = jest.requireActual('react');
  const {View} = jest.requireActual('react-native');
  const counter = {mounted: 0};
  return {
    __esModule: true,
    ...actual,
    __counter: counter,
    PosterCard: R.forwardRef((_props: unknown, _ref: unknown) => {
      R.useEffect(() => {
        counter.mounted += 1;
        return () => {
          counter.mounted -= 1;
        };
      }, []);
      return R.createElement(View);
    }),
  };
});

const cardsMock = jest.requireMock('../src/home/Cards') as {__counter: {mounted: number}};

const N = 400;
const CARDS: CardModel[] = Array.from({length: N}, (_, i) => ({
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

/** Card montate sul primo frame, con la griglia come la monta BrowseScreen. */
function firstFrame(startAt: number): number {
  let r: TestRenderer.ReactTestRenderer | null = null;
  act(() => {
    r = TestRenderer.create(
      <PosterGrid
        cards={CARDS}
        W={1920}
        H={1080}
        hPad={64}
        listH={900}
        startAt={startAt}
        focus={{index: startAt, token: 1}}
        onFocusItem={(_i: number) => {}}
        onPressItem={(_i: number) => {}}
      />,
    );
  });
  const n = cardsMock.__counter.mounted;
  act(() => r?.unmount());
  return n;
}

describe('il primo frame della griglia dei poster costa un finestra, non la lista', () => {
  const g = gridGeometry(1920, 1080, 64);
  const rows = Math.ceil(N / g.cols);

  beforeEach(() => {
    cardsMock.__counter.mounted = 0;
  });

  it(`colonne: ${g.cols}, righe: ${rows}, card: ${N}`, () => {
    expect(g.cols).toBe(8);
    expect(rows).toBe(50);
  });

  it('una griglia aperta in cima monta una finestra di card', () => {
    const n = firstFrame(0);
    expect(n).toBeGreaterThan(0);
    // Il caso di tutti i giorni: le 4 righe di sempre, non di piu'.
    expect(n).toBeLessThanOrEqual(4 * g.cols);
  });

  it('riaprire la cartella in profondita non monta la lista intera', () => {
    const startAt = 350; // riga 43 di 50
    const n = firstFrame(startAt);
    // Il primo frame e' al piu' una finestra di righe: mai piu' di 12 * cols.
    expect(n).toBeLessThanOrEqual(12 * g.cols);
    // E non e' il 92% dell'elenco come prima.
    expect(n).toBeLessThan(rows * g.cols * 0.5);
  });
});