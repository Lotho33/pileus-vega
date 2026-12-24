// Regression (audit: "La riga live si ricarica sotto il focus: l'hero mostra
// un titolo diverso da quello evidenziato"): la riga live si ricarica ogni 60 s
// e la sua riga non si remonta (key = row.id). Un nuovo evento entra in testa
// alla lista ([X, A]): la card evidenziata (slot 0) è ora X, ma la guard
// sull'hero ricontrolla solo se la card dell'hero è *uscita* dalla riga
// (`cards.some(c => c.key === heroCard.current)`), non se ha *cambiato posto*.
// A resta in lista, quindi l'hero non viene mai ricommitato e nessun evento di
// focus arriva (lo slot non si è mosso): l'hero continua a mostrare A con
// sfondo, logo e descrizioni di A.

import React from 'react';
import {Image} from 'react-native';
import TestRenderer, {act} from 'react-test-renderer';
import type {CatalogDef, CatalogItem, PluginInfo} from '../src/gen/media';
import type {HeroStore} from '../src/home/Hero';

/** What getCatalog answers with, right now. */
let mockItems: CatalogItem[] = [];
/** The props PluginHome handed the row: cards and onFocusCard. */
const mockRow: {current: Record<string, unknown> | null} = {current: null};
/** The hero store PluginHome created, so what it shows can be read. */
let mockHero: HeroStore | null = null;

const liveItem = (id: string, title: string) =>
  ({
    id,
    title,
    mediaType: 'video',
    posterUrl: `https://x.invalid/${id}.png`,
    extra: {fanart_url: `https://x.invalid/${id}-bg.png`, plot: `plot di ${title}`},
  } as unknown as CatalogItem);

jest.mock('../src/core/api', () => {
  const known: Record<string, unknown> = {
    getCatalog: async () => ({items: mockItems, hasMore: false}),
    getNewEpisodes: async () => [],
  };
  return {
    __esModule: true,
    // Lazy: anything else (hero, warm…) answers empty.
    mycelium: new Proxy(known, {get: (t, k) => (k in t ? t[String(k)] : async () => ({items: [], hasMore: false}))}),
  };
});

jest.mock('../src/home/Hero', () => {
  const actual = jest.requireActual('../src/home/Hero');
  return {
    ...actual,
    createHeroStore: () => {
      const store = actual.createHeroStore();
      // PluginHome calls it in a useRef initializer, so once per render: only
      // the first one is the store it writes to.
      if (!mockHero) {
        mockHero = store;
      }
      return store;
    },
  };
});

// The row is replaced by a prop capture: the cells' native focus is not what
// is measured, the cards PluginHome holds and the hero it commits are.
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

describe('la riga live che si ricarica sotto il focus', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;

  beforeEach(() => {
    mockItems = [liveItem('a', 'Evento A')];
    mockRow.current = null;
    mockHero = null;
    // Fake timers for the app's own ones, but async act() drives itself with
    // setImmediate: faking it makes it never flush.
    jest.useFakeTimers({doNotFake: ['setImmediate']});
    jest.spyOn(Image, 'prefetch').mockImplementation(() => Promise.resolve(true));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    act(() => r?.unmount());
    r = null;
    jest.useRealTimers();
  });

  /** The home mounted on the live row, its first page on screen. */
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
    await settle();
  }

  async function settle(rounds = 6) {
    for (let i = 0; i < rounds; i++) {
      await act(async () => {
        jest.advanceTimersByTime(20);
      });
    }
  }

  /** The cards the row was handed on its last render. */
  function rowCards(): Array<{key: string; title: string}> {
    const cards = (mockRow.current?.cards ?? []) as Array<{key: string; title: string}>;
    expect(cards.length).toBeGreaterThan(0);
    return cards;
  }

  it("l'hero segue la card che il focus tiene sullo stesso slot", async () => {
    await home();
    // Evento A in onda: la card evidenziata è la prima e l'hero la mostra.
    expect(rowCards().map(c => c.title)).toEqual(['Evento A']);
    expect(mockHero?.get()?.title).toBe('Evento A');
    // Il focus si posiziona sulla prima card (nessun ←/→ dopo questo).
    act(() => {
      (mockRow.current?.onFocusCard as (i: number, held: boolean, slid: boolean) => void)(0, false, false);
    });

    // Un nuovo evento va in onda: entra in testa alla riga, A resta in lista.
    mockItems = [liveItem('x', 'Evento X'), liveItem('a', 'Evento A')];
    await act(async () => {
      jest.advanceTimersByTime(LIVE_REFRESH_MS);
    });
    await settle(2);

    // La riga si è ricaricata: lo slot 0, quello evidenziato, è ora Evento X.
    expect(rowCards().map(c => c.title)).toEqual(['Evento X', 'Evento A']);
    // Lo slot non si è mosso, nessun evento di focus arriva: l'hero deve
    // ricommitare la card che il focus tiene, non quella uscita dalla riga.
    expect(mockHero?.get()?.title).toBe('Evento X');
    expect(mockHero?.get()?.key).toBe('p1:x');
    expect(mockHero?.get()?.plot).toBe('plot di Evento X');
  });
});
