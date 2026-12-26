// Regression (audit A2): una cartella non ha cache. BrowseScreen la legge con
// browseAll() dentro l'istanza, e lo stack dei details è uno slot unico: aprire
// un related title smonta la pagina e Indietro la rimonta, rifacendo tutte le
// pagine Browse di una cartella letta secondi prima — e mostrando il Spinner
// fino all'ultima pagina. SeriesLayout.loadSeason ha già la stessa cache a
// livello di modulo (seasonCache, cap + remember()) per lo stesso motivo.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockBrowse = jest.fn();
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {browse: (...a: unknown[]) => mockBrowse(...(a as [string, string, string, number]))},
}));

// The real Spinner is an Animated.loop whose timers outlive the test.
jest.mock('../src/components/Spinner', () => ({Spinner: () => null}));

import {BrowseScreen} from '../src/details/BrowseScreen';
import {BrowseResponse, CatalogItem} from '../src/gen/media';
import {computeLayout} from '../src/home/layout';

const L = computeLayout(1920, 1080);
const TOTAL = 100;
const PAGE = 50;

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

/** A plugin that pages: page 1 of 2, then the rest with hasMore false. */
const paged = () =>
  mockBrowse.mockImplementation(async (_pluginId: string, _parentId: string, _child: string, page = 1) =>
    BrowseResponse.fromPartial({
      items: movies(page === 1 ? PAGE : TOTAL),
      episodes: [],
      hasMore: page === 1,
    }),
  );

const onBack = () => {};
const onOpen = () => {};
const onPlay = () => {};

const screen = (parentId: string) => (
  <BrowseScreen pluginId="p" parentId={parentId} title="Film" L={L} onBack={onBack} onOpen={onOpen} onPlay={onPlay} />
);

const mounted = (r: TestRenderer.ReactTestRenderer) => JSON.stringify(r.toJSON());

describe('BrowseScreen: una cartella letta non si rilegge a ogni mount', () => {
  const open: TestRenderer.ReactTestRenderer[] = [];

  beforeEach(() => {
    mockBrowse.mockReset();
    paged();
  });
  afterEach(() => {
    act(() => open.splice(0).forEach(r => r.unmount()));
  });

  it('due mount della stessa cartella: due Browse, non quattro', async () => {
    act(() => {
      open.push(TestRenderer.create(screen('folder-cache')));
    });
    await act(async () => {});
    expect(mockBrowse).toHaveBeenCalledTimes(2);
    expect(mounted(open[0])).toContain('Film 1');
    act(() => open[0].unmount());

    // Back da un related title: la pagina rimonta, la cartella è la stessa.
    act(() => {
      open.push(TestRenderer.create(screen('folder-cache')));
    });
    // Nessun spinner e nessun RPC: la cartella già letta serve la griglia.
    expect(mounted(open[1])).toContain('Film 1');
    await act(async () => {});
    expect(mockBrowse).toHaveBeenCalledTimes(2);
  });

  it('una cartella diversa si legge, e una lettura tagliata si rilegge', async () => {
    // Una cartella mai letta si legge, pagina per pagina.
    act(() => {
      open.push(TestRenderer.create(screen('folder-two')));
    });
    await act(async () => {});
    expect(mockBrowse).toHaveBeenCalledTimes(2);
    expect(mounted(open[0])).toContain('Film 1');
    act(() => open[0].unmount());

    // Una cartella la cui seconda pagina va perso: browseAll la restituisce
    // tagliata (hasMore true) e non va memorizzata, come una stagione tagliata.
    let cut = 0;
    mockBrowse.mockImplementation(async (_pluginId: string, _parentId: string, _child: string, page = 1) => {
      cut++;
      if (page > 1) {
        throw new Error('pagina perso');
      }
      return BrowseResponse.fromPartial({items: movies(PAGE), episodes: [], hasMore: true});
    });
    act(() => {
      open.push(TestRenderer.create(screen('folder-cut')));
    });
    await act(async () => {});
    expect(cut).toBe(2);
    act(() => open[1].unmount());
    act(() => {
      open.push(TestRenderer.create(screen('folder-cut')));
    });
    await act(async () => {});
    expect(cut).toBe(4);
  });

  it('dopo qualche minuto si rilegge: un episodio uscito nel frattempo si vede', async () => {
    // The clock keeps running, only shifted: act() waits on it.
    const real = Date.now;
    let ahead = 0;
    const now = jest.spyOn(Date, 'now').mockImplementation(() => real() + ahead);
    try {
      act(() => {
        open.push(TestRenderer.create(screen('folder-old')));
      });
      await act(async () => {});
      expect(mockBrowse).toHaveBeenCalledTimes(2);
      act(() => open[0].unmount());

      ahead = 6 * 60_000;
      act(() => {
        open.push(TestRenderer.create(screen('folder-old')));
      });
      await act(async () => {});
      expect(mockBrowse).toHaveBeenCalledTimes(4);
    } finally {
      now.mockRestore();
    }
  });
});
