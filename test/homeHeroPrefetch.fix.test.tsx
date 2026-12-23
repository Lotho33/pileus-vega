// Regression (audit: "Tempesta di Image.prefetch full-screen e RPC GetDetails
// non debounced su pressioni rapide ←/→"): nella Home, 8 pressioni rapide di
// ←/→ (una ogni ~60 ms, senza tenere premuto) attraversano 8 carte. BG_SETTLE_MS
// rimanda il cambio di sfondo in HeroBackground, ma onFocusCard con HERO_NOW
// prefetchava subito backdrop e logo per ogni carta attraversata e commitHero
// lanciava subito mycelium.prefetchDetails (e fetchCwHero): 8 decodifiche
// full-screen e 8 RPC GetDetails durante lo scorrimento. I download del hero
// devono aspettare che il focus si posizi su una carta (BG_SETTLE_MS).

import React from 'react';
import {Image} from 'react-native';
import TestRenderer, {act} from 'react-test-renderer';
import type {CatalogDef, CatalogItem, PluginInfo} from '../src/gen/media';

// Read inside the jest.mock factories: prefixed with mock.
const mockDetails: string[] = [];
const mockPrefetch: string[] = [];
/** The props PluginHome handed the row: onFocusCard is what a key press calls. */
const mockRow: {current: Record<string, unknown> | null} = {current: null};

jest.mock('../src/core/api', () => {
  const items = Array.from({length: 12}, (_, k) => ({
    id: `m${k}`,
    title: `Film ${k}`,
    mediaType: 'movie',
    posterUrl: 'https://example.invalid/p.png',
    extra: {},
  })) as unknown as CatalogItem[];
  const known: Record<string, unknown> = {
    getCatalog: async () => ({items, hasMore: false}),
    getSearchFilters: async () => [],
    getNewEpisodes: async () => [],
    prefetchDetails: (_pluginId: string, mediaId: string) => {
      mockDetails.push(mediaId);
    },
  };
  return {
    __esModule: true,
    // Lazy: anything else (hero, warm…) answers empty.
    mycelium: new Proxy(known, {get: (t, k) => (k in t ? t[String(k)] : async () => ({items: [], hasMore: false}))}),
  };
});

// The row is replaced by a prop capture: a key press reaches PluginHome
// through onFocusCard, and the cells themselves are not what is measured.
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
const catalogs = [{id: 'movies', name: 'Film', type: 'movie'}] as CatalogDef[];

describe('una sequenza rapida di ←/→ nella Home', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;

  beforeEach(() => {
    mockDetails.length = 0;
    mockPrefetch.length = 0;
    mockRow.current = null;
    jest.useFakeTimers();
    jest.spyOn(Image, 'prefetch').mockImplementation((uri: string) => {
      mockPrefetch.push(String(uri));
      return Promise.resolve(true);
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    act(() => r?.unmount());
    r = null;
    jest.useRealTimers();
  });

  /** The home mounted, its first row on screen. */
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
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        jest.advanceTimersByTime(20);
      });
    }
  }

  it('le carte attraversate non attivano nessun download', async () => {
    await home();
    const onFocusCard = mockRow.current?.onFocusCard as ((i: number, held: boolean, slid: boolean) => void) | undefined;
    expect(typeof onFocusCard).toBe('function');
    // What the first card already asked for is not what is measured.
    mockDetails.length = 0;
    mockPrefetch.length = 0;
    // 8 pressioni rapide: nessuna attesa tra loro (60 ms l'una, sotto il settle).
    act(() => {
      for (let i = 1; i <= 8; i++) {
        onFocusCard?.(i, false, false);
      }
    });
    expect(mockDetails).toHaveLength(0);
    expect(mockPrefetch).toHaveLength(0);
  });

  it('si scarica una sola volta, per la carta su cui il focus si posata', async () => {
    await home();
    const onFocusCard = mockRow.current?.onFocusCard as ((i: number, held: boolean, slid: boolean) => void) | undefined;
    mockDetails.length = 0;
    mockPrefetch.length = 0;
    act(() => {
      for (let i = 1; i <= 8; i++) {
        onFocusCard?.(i, false, false);
      }
    });
    // Il settle è passato: la carta resting scarica, le altre no.
    act(() => {
      jest.advanceTimersByTime(400);
    });
    expect(mockDetails).toHaveLength(1);
    // Backdrop e logo di una sola carta, non di tutte le otto.
    expect(mockPrefetch.length).toBeGreaterThan(0);
    expect(mockPrefetch.length).toBeLessThanOrEqual(2);
  });
});
