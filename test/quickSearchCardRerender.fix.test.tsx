// Regression (audit: "La ricerca rapida ri-renderizza le card a ogni lettera e
// a ogni ←/→"): Results tiene lo stato `focused` above un FlatList con
// renderItem e handlers inline, e openItem dipende da `query`. Digitare
// (openItem nuovo a ogni lettera, Results non memoizzato) e premere ←/→
// (focused cambia, tutte le 8 anteprime si ri-renderizzano) rimette in lavoro
// le card per un look che non è cambiato: posterSrc() (base64 dell'URL
// proxato) e il gradient/zoom per ciascuna.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {CatalogItem, PluginInfo} from '../src/gen/media';

// ── the server ────────────────────────────────────────────────────────────
const mockApi: Record<string, unknown> = {
  search: async () => ({
    items: Array.from({length: 8}, (_, i) => ({
      id: `m${i}`,
      title: `Film ${i}`,
      mediaType: 'movie',
      posterUrl: 'https://example.invalid/p.png',
      extra: {},
    })) as CatalogItem[],
  }),
};
// The proxy is built over an empty target and reads mockApi on access: the
// factory runs before the const below is initialised.
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: new Proxy({} as Record<string, unknown>, {get: (_t, k) => mockApi[String(k)]}),
}));
jest.mock('../src/core/remote', () => ({attachRemoteText: () => {}, detachRemoteText: () => {}}));
jest.mock('../src/core/recentSearches', () => ({
  __esModule: true,
  recentSearches: {list: () => [], clear: () => {}},
  RecentSearchRecorder: class {
    typing() {}
    settled() {}
    submit() {}
    dispose() {}
  },
}));
/** The on-screen keyboard's props: what typing goes through. */
const mockKb: {current: {onChange: (t: string) => void} | null} = {current: null};
jest.mock('../src/components/OnScreenKeyboard', () => ({
  __esModule: true,
  OnScreenKeyboard: (p: {onChange: (t: string) => void}) => {
    mockKb.current = p;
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

import {QuickSearch} from '../src/home/QuickSearch';
import {computeLayout} from '../src/home/layout';

const plugin = {pluginId: 'p1', name: 'Plugin', capabilities: ['catalog']} as PluginInfo;
const noop = () => {};

describe('la ricerca rapida non ri-renderizza le anteprime per nulla', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;

  beforeEach(() => {
    mockRenders.length = 0;
    mockKb.current = null;
    jest.useFakeTimers();
  });

  afterEach(() => {
    act(() => r?.unmount());
    r = null;
    jest.useRealTimers();
  });

  /** The panel open with its preview row on screen. */
  async function panel() {
    await act(async () => {
      r = TestRenderer.create(
        <QuickSearch
          plugin={plugin}
          L={computeLayout(1920, 1080)}
          open
          onClose={noop}
          onOpenItem={noop}
          onOpenFullSearch={noop}
        />,
      );
    });
    act(() => mockKb.current?.onChange('du'));
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await act(async () => {});
  }

  it('digitare non ri-renderizza le card già a schermo', async () => {
    await panel();
    expect(mockRenders.length).toBeGreaterThan(0);
    const base = mockRenders.length;
    // Tre lettere: il debounce riparte, i risultati sono ancora i vecchi.
    act(() => {
      mockKb.current?.onChange('dun');
      mockKb.current?.onChange('dune');
      mockKb.current?.onChange('dune ');
    });
    expect(mockRenders.length).toBe(base);
  });

  it('un ←/→ ri-renderizza la card che ha preso il focus, non tutte', async () => {
    await panel();
    const base = mockRenders.length;
    expect(base).toBeGreaterThan(1);
    // ←/→ sulla seconda card: il focus si sposta su un'altra da quella di
    // partenza (la prima: React non si renderebbe).
    const card = r!.root.findAll(x => x.props.accessibilityLabel === 'Film 1')[0];
    expect(card).toBeDefined();
    act(() => card.props.onFocus());
    // Una sola: il suo stato di focus, il look che si accende. Le altre
    // sette stanno ferme, e il titolo sopra cambia lo stesso.
    expect(mockRenders.length - base).toBe(1);
  });
});
