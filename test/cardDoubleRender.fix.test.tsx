// Regression (audit: "Doppio re-render completo delle card a ogni passo ←/→"):
// CarouselRow dice già alla carta come appaio (prop `lit`, mossa sulla
// pressione del tasto), e `p.lit ?? focused` ignora `focused` quando `lit` è
// presente. Ma onFocus/onBlur chiamano comunque setFocused(true/false), uno
// frame dopo lit.set(): ogni carta toccata dallo scorrimento si renderizza due
// volte — due volte posterSrc() (base64 dell'URL proxato) e due volte la
// interpolazione del zoom, a metà animazione.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {LandscapeCard, PosterCard} from '../src/home/Cards';
import type {CardModel} from '../src/home/model';

// Every posterSrc() call is one render of the card that asks for it.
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

const TITLE = 'Dune';

function card(): CardModel {
  return {
    key: 'k1',
    open: {pluginId: 'p', mediaId: 'm', mediaType: 'movie', isDir: false, title: TITLE, view: 'details'},
    title: TITLE,
    image: 'https://example.invalid/p.png',
    overline: '',
    progress: 0,
    progressLabel: '',
    badge: '',
    hero: {key: 'k1', title: TITLE, logo: '', year: 0, rating: 0, genres: [], plot: '', background: ''},
  };
}

/** The card's Pressable: what the platform calls on a focus change. */
function pressable(r: TestRenderer.ReactTestRenderer) {
  const n = r.root.findAll(x => x.props.accessibilityLabel === TITLE)[0];
  return n.props as {onFocus: () => void; onBlur: () => void};
}

describe('una carta non si renderizza due volte a ogni passo ←/→', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;

  afterEach(() => {
    act(() => r?.unmount());
    r = null;
    mockRenders.length = 0;
  });

  it('PosterCard', () => {
    act(() => {
      r = TestRenderer.create(
        <PosterCard
          card={card()}
          lit={false}
          width={200}
          height={300}
          preferred
          onFocus={() => {}}
          onPress={() => {}}
        />,
      );
    });
    const base = mockRenders.length;
    expect(base).toBe(1);
    // ←/→: la carta entra in focus e poi esce, con `lit` già detto dalla riga.
    act(() => pressable(r!).onFocus());
    act(() => pressable(r!).onBlur());
    expect(mockRenders.length).toBe(base);
  });

  it('LandscapeCard', () => {
    act(() => {
      r = TestRenderer.create(
        <LandscapeCard
          card={card()}
          lit={false}
          width={320}
          height={180}
          preferred
          onFocus={() => {}}
          onPress={() => {}}
        />,
      );
    });
    const base = mockRenders.length;
    expect(base).toBe(1);
    act(() => pressable(r!).onFocus());
    act(() => pressable(r!).onBlur());
    expect(mockRenders.length).toBe(base);
  });

  it('senza la prop `lit` la carta segue comunque il focus nativo', () => {
    act(() => {
      r = TestRenderer.create(
        <PosterCard card={card()} width={200} height={300} preferred={false} onFocus={() => {}} onPress={() => {}} />,
      );
    });
    const base = mockRenders.length;
    act(() => pressable(r!).onFocus());
    // Il bordo si accende: la carta si renderizza, una volta sola.
    expect(mockRenders.length).toBe(base + 1);
  });
});
