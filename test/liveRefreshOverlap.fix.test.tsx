// Regression (audit: "La ricarica della riga live non ha nessuna guard
// sull'in-flight"): il tick dei 60 s di PluginHome controlla solo `cur.loading`
// (che il tick non mette mai) e `cur.page > 1`. Un `getCatalog` resta in volo
// fino al deadline del client (20 s + 3 s di guard), e con tre o più righe live
// un pass dura più del tick: il tick successivo parte mentre il precedente è
// ancora in attesa. Le richieste si cumulano e le risposte arrivano fuori
// ordine — il `setState` della ricarica non ha contatore di generazione, quindi
// la risposta vecchia rimette la riga indietro fino al tick successivo.

import React from 'react';
import {Image} from 'react-native';
import TestRenderer, {act} from 'react-test-renderer';
import type {CatalogDef, CatalogItem, PluginInfo} from '../src/gen/media';

/** Le chiamate getCatalog ancora in attesa: il test le risolve a mano. */
const mockPending: Array<{catalogId: string; resolve: (items: CatalogItem[]) => void}> = [];
/** Risposta immediata finché il test non la lascia in volo. */
let mockDefer = false;
/** Le card che la riga ha ricevuto all'ultimo render. */
const mockRow: {current: Record<string, unknown> | null} = {current: null};

const mockLiveItem = (id: string, title: string) =>
  ({
    id,
    title,
    mediaType: 'video',
    posterUrl: `https://x.invalid/${id}.png`,
  } as unknown as CatalogItem);

jest.mock('../src/core/api', () => {
  const known: Record<string, unknown> = {
    getCatalog: (_pluginId: string, catalogId: string) =>
      mockDefer
        ? new Promise(resolve => {
            mockPending.push({catalogId, resolve: (items: CatalogItem[]) => resolve({items, hasMore: false})});
          })
        : Promise.resolve({items: [mockLiveItem('a', 'Evento A')], hasMore: false}),
    getNewEpisodes: async () => [],
  };
  return {
    __esModule: true,
    mycelium: new Proxy(known, {get: (t, k) => (k in t ? t[String(k)] : async () => ({items: [], hasMore: false}))}),
  };
});

jest.mock('../src/home/CarouselRow', () => ({
  __esModule: true,
  captionBlock: (fs: number) => fs * 2.6 + 16,
  CarouselRow: (p: Record<string, unknown>) => {
    mockRow.current = p;
    return null;
  },
}));

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}}), removeEventListener: () => {}}),
    AppState: {currentState: 'active', addEventListener: () => {}, removeEventListener: () => {}},
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {PluginHome} from '../src/home/PluginHome';
import {computeLayout} from '../src/home/layout';

const noop = () => {};
const plugin = {pluginId: 'p1', name: 'Plugin', capabilities: ['catalog']} as PluginInfo;
const catalogs = [{id: 'live1', name: 'In onda', type: 'live'}] as CatalogDef[];
const LIVE_REFRESH_MS = 60_000;

describe("la ricarica live senza guard sull'in-flight", () => {
  let r: TestRenderer.ReactTestRenderer | null = null;

  beforeEach(() => {
    mockPending.length = 0;
    mockDefer = false;
    mockRow.current = null;
    jest.useFakeTimers({doNotFake: ['setImmediate']});
    jest.spyOn(Image, 'prefetch').mockImplementation(() => Promise.resolve(true));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    act(() => r?.unmount());
    r = null;
    jest.useRealTimers();
  });

  /** La home montata sulla riga live, con la prima pagina a schermo. */
  async function home() {
    await act(async () => {
      r = TestRenderer.create(
        <PluginHome
          plugin={plugin}
          catalogs={catalogs}
          cw={[]}
          L={computeLayout(1920, 1080)}
          navOpen={false}
          inactive={false}
          refocus={{token: 0, restore: false}}
          onOpenNav={noop}
          onOpenSearch={noop}
          onOpenItem={noop}
          onCardMenu={noop}
        />,
      );
    });
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        jest.advanceTimersByTime(20);
      });
    }
  }

  /** Un tick dei 60 s, senza che le risposte in volo arrivino. */
  async function tick() {
    await act(async () => {
      jest.advanceTimersByTime(LIVE_REFRESH_MS);
    });
  }

  /** Risposta di una chiamata in volo, committata nello stato. */
  async function answer(p: (typeof mockPending)[number], items: CatalogItem[]) {
    await act(async () => {
      p.resolve(items);
    });
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        jest.advanceTimersByTime(20);
      });
    }
  }

  function rowTitles(): string[] {
    return ((mockRow.current?.cards ?? []) as Array<{title: string}>).map(c => c.title);
  }

  it('un GetCatalog per tick anche con il precedente ancora in volo', async () => {
    await home();
    mockDefer = true;
    await tick();
    expect(mockPending.length).toBe(1);
    // Il server è più lento del tick (o le righe live sono tre e il pass dura
    // 3 × 23 s): il tick dopo parte con la richiesta ancora aperta.
    await tick();
    expect(mockPending.length).toBe(1);
  });

  it('una risposta vecchia che arriva per ultima non rimette la riga indietro', async () => {
    await home();
    mockDefer = true;
    await tick();
    await tick();
    // L'ultima risposta emessa è la più recente: arriva per prima.
    await answer(mockPending[mockPending.length - 1], [mockLiveItem('x', 'Evento X'), mockLiveItem('a', 'Evento A')]);
    expect(rowTitles()).toEqual(['Evento X', 'Evento A']);
    // Poi risponde una di quelle emesse prima: la riga non deve tornare indietro.
    for (const p of mockPending.slice(0, -1).reverse()) {
      await answer(p, [mockLiveItem('a', 'Evento A')]);
    }
    expect(rowTitles()).toEqual(['Evento X', 'Evento A']);
  });
});
