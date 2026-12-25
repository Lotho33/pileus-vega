// Regression (audit M1: "la stessa query cercata due volte al handoff
// QuickSearch → ricerca completa"): la preview di QuickSearch ha già in
// schermo la pagina 1 di «star», ma openFull() consegnava solo la query e
// SearchScreen, montato con initialQuery, rilanciava dopo il debounce lo
// stesso RPC (stesso plugin, stessa query, pagina 1, filtri {}). Due round
// trip identici, e lo schermo completo aperto vuoto per 350 ms.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {CatalogItem, PluginInfo} from '../src/gen/media';

// ── il server ─────────────────────────────────────────────────────────────
interface SearchReply {
  items: CatalogItem[];
  hasMore: boolean;
}

const PAGE = 20;
const items = (): CatalogItem[] =>
  Array.from({length: PAGE}, (_, i) => ({
    id: `m${i}`,
    title: `Film ${i}`,
    mediaType: 'movie',
    posterUrl: '',
    extra: {},
  })) as CatalogItem[];

/** Una richiesta, come la la vede il plugin: plugin|query|pagina|filtri. */
const calls: string[] = [];
const STAR = 'p1|star|1|{}';

jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {
    search: (pluginId: string, query: string, page?: number, filters?: Record<string, string>) => {
      calls.push(`${pluginId}|${query}|${page ?? 1}|${JSON.stringify(filters ?? {})}`);
      return Promise.resolve<SearchReply>({items: items(), hasMore: true});
    },
    getSearchFilters: () => Promise.resolve([]),
  },
}));
jest.mock('../src/core/remote', () => ({attachRemoteText: () => {}, detachRemoteText: () => {}}));
jest.mock('../src/core/recentSearches', () => ({
  __esModule: true,
  recentSearches: {list: () => [], clear: () => {}, add: () => {}},
  RecentSearchRecorder: class {
    typing() {}
    settled() {}
    submit() {}
    dispose() {}
  },
}));
/** Le props della tastiera a schermo: da lì si digita. */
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

import {QuickSearch} from '../src/home/QuickSearch';
import {computeLayout} from '../src/home/layout';
import {SearchScreen, type SeededResults} from '../src/search/SearchScreen';

const plugin = {pluginId: 'p1', name: 'Plugin', capabilities: ['catalog']} as PluginInfo;
const noop = () => {};
const L = computeLayout(1920, 1080);

/** La pagina 1 che la preview ha già risposto: quello che passa il handoff. */
type Handoff = [string, SeededResults | undefined];

/** Lo schermo completo così come HomeScreen lo monta dopo il handoff. */
function Screen({query, seed}: {query: string; seed: SeededResults | undefined}) {
  return (
    <SearchScreen
      plugin={plugin}
      initialQuery={query}
      initialResults={seed}
      covered={false}
      onClose={noop}
      onOpenItem={noop}
    />
  );
}

let r: TestRenderer.ReactTestRenderer | null = null;
/** Le args di onOpenFullSearch: la narrowing non attraversa la callback. */
let handoff: Handoff | null = null;
function taken(): Handoff {
  const h = handoff;
  expect(h).not.toBeNull();
  return h as Handoff;
}

function press(label: string) {
  const node = r!.root.find(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
  act(() => {
    node.props.onPress();
  });
}

function titles(): string[] {
  const out = new Set<string>();
  const walk = (i: TestRenderer.ReactTestInstance) => {
    const label = i.props?.accessibilityLabel;
    if (typeof label === 'string' && label.startsWith('Film ')) {
      out.add(label);
    }
    i.children.forEach(c => {
      if (typeof c !== 'string') {
        walk(c);
      }
    });
  };
  walk(r!.root);
  return [...out];
}

describe('il handoff quick search → ricerca completa', () => {
  beforeEach(() => {
    calls.length = 0;
    mockKb.current = null;
    handoff = null;
    jest.useFakeTimers();
  });

  afterEach(() => {
    act(() => r?.unmount());
    r = null;
    jest.useRealTimers();
  });

  /** La quick search aperta con «star» già cercato: la preview a schermo. */
  async function typedPreview() {
    await act(async () => {
      r = TestRenderer.create(
        <QuickSearch
          plugin={plugin}
          L={L}
          open
          onClose={noop}
          onOpenItem={noop}
          onOpenFullSearch={(...a: Handoff) => {
            handoff = a;
          }}
        />,
      );
    });
    act(() => mockKb.current?.onChange('star'));
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await act(async () => {});
  }

  /** Digita, aspetta la preview e preme «Vedi tutti i risultati (+12)». */
  async function handoffToFullSearch() {
    await typedPreview();
    expect(calls).toEqual([STAR]);
    press('Vedi tutti i risultati (+12)');
    return taken();
  }

  it('«Vedi tutti» consegna la pagina 1 già a schermo, non solo la query', async () => {
    const [query, seed] = await handoffToFullSearch();
    expect(query).toBe('star');
    // Tutta la pagina (la preview ne mostra 8): il paging non deve saltare
    // le card che non sono arrivate sullo schermo.
    expect(seed?.variant).toBe('poster');
    expect(seed?.hasMore).toBe(true);
    expect(seed?.cards.map(c => c.title)).toHaveLength(PAGE);
  });

  it('la ricerca completa non richiama la query che la preview ha già risposto', async () => {
    const [query, seed] = await handoffToFullSearch();
    await act(async () => {
      r!.update(<Screen query={query} seed={seed} />);
    });
    // I risultati sono a schermo subito: nessuno scheletro, nessuna attesa.
    expect(titles().length).toBeGreaterThan(0);

    // E la finestra del debounce passa senza un secondo round trip.
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await act(async () => {});
    expect(calls).toEqual([STAR]);
  });

  it('il paging della pagina seedata riparte dalla pagina 2', async () => {
    const [query, seed] = await handoffToFullSearch();
    // Una pagina 1 corta (la riga chiede la pagina dopo quella a schermo):
    // con la seed il «Carica altri» riparte dalla 2, mai dalla 1.
    const short: SeededResults = {cards: (seed?.cards ?? []).slice(0, 3), variant: 'poster', hasMore: true};
    calls.length = 0;
    await act(async () => {
      r!.update(<Screen query={query} seed={short} />);
    });
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    expect(calls).toEqual(['p1|star|2|{}']);
  });

  it('una query nuova digitata cerca ancora', async () => {
    const [query, seed] = await handoffToFullSearch();
    calls.length = 0;
    await act(async () => {
      r!.update(<Screen query={query} seed={seed} />);
    });
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    expect(calls).toEqual([]);
    act(() => mockKb.current?.onChange('starc'));
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await act(async () => {});
    expect(calls).toEqual(['p1|starc|1|{}']);
  });
});
