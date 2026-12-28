// Regression (audit A1): BrowseScreen costruisce `gridCards` nel corpo del
// render, quindi un re-render del genitore con le stesse props (la Home che si
// ri-renderizza dietro il player, o il token del refocus che lo richiude)
// passa a PosterGrid un array nuovo: il useMemo di `rows` non scatta, il memo
// di GridRow/PosterCard non tiene e l'intera griglia torna a lavorare —
// catalogCard() per ogni voce e posterSrc() (l'URL base64 proxato) per ogni
// card montata. PosterGrid tiene già l'identità delle callback (le legge
// through un ref) e il focus per token numerico: è l'array delle card che
// rompe la catena.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockBrowse = jest.fn();
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {browse: (...a: unknown[]) => mockBrowse(...(a as [string, string, string]))},
}));

// The real Spinner is an Animated.loop whose timers outlive the test.
jest.mock('../src/components/Spinner', () => ({Spinner: () => null}));

// Every catalogCard() call is one CardModel the page built.
jest.mock('../src/home/model', () => {
  const actual = jest.requireActual('../src/home/model');
  return {...actual, __esModule: true, catalogCard: jest.fn(actual.catalogCard)};
});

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

import {BrowseScreen} from '../src/details/BrowseScreen';
import {catalogCard} from '../src/home/model';
import {BrowseResponse, CatalogItem} from '../src/gen/media';
import {computeLayout} from '../src/home/layout';

const L = computeLayout(1920, 1080);
const N = 200;
const built = () => (catalogCard as unknown as jest.Mock).mock.calls.length;

const movies = (n: number): CatalogItem[] =>
  Array.from({length: n}, (_, i) =>
    CatalogItem.fromPartial({
      id: `m-${i + 1}`,
      title: `Film ${i + 1}`,
      mediaType: 'movie',
      posterUrl: `https://example.invalid/p${i + 1}.png`,
      isDir: false,
    }),
  );

// Same values, fresh closures: what a parent re-render hands down.
const onBack = () => {};
const onOpen = () => {};
const onPlay = () => {};

const screen = () => (
  <BrowseScreen pluginId="p" parentId="folder" title="Film" L={L} onBack={onBack} onOpen={onOpen} onPlay={onPlay} />
);

describe('BrowseScreen: un re-render del genitore non ricostruisce la griglia', () => {
  const open: TestRenderer.ReactTestRenderer[] = [];

  beforeEach(() => {
    mockBrowse.mockResolvedValue(BrowseResponse.fromPartial({items: movies(N), episodes: [], hasMore: false}));
    (catalogCard as unknown as jest.Mock).mockClear();
    mockRenders.length = 0;
  });
  afterEach(() => {
    act(() => open.splice(0).forEach(r => r.unmount()));
    mockBrowse.mockReset();
  });

  it('stesse props: nessuna CardModel nuova e nessuna card ri-renderizzata', async () => {
    act(() => {
      open.push(TestRenderer.create(screen()));
    });
    await act(async () => {});
    const r = open[0];

    // The folder is a grid of N cards, built once.
    expect(built()).toBe(N);
    const srcs = mockRenders.length;
    expect(srcs).toBeGreaterThan(0);

    // La Home si ri-renderizza dietro il player: BrowseScreen riceve le stesse props.
    act(() => {
      r.update(screen());
    });
    expect(built()).toBe(N);
    expect(mockRenders.length).toBe(srcs);
  });
});
