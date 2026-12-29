// Regression (audit MEDIA 2): «ogni ripetizione del tasto su uno stepper lancia
// una ricerca completa, anche se il valore non cambia». Lo stepper dell'anno
// clampa al massimo e ri-applica il valore già a schermo, setFilter costru
// sempre un oggetto nuovo e SearchScreen vede il cambio per identità dell'oggetto
// con debounce 0 ms: un «+» tenuto premuto (≈5 premi/s) manda una RPC di ricerca
// identica per ogni premio, tutte in volo, e solo l'ultima può essere mostrata.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {CatalogItem, PluginInfo, SearchFilter} from '../src/gen/media';

/** L'anno massimo dello stepper: quello corrente, come FilterPanel. */
const YEAR = String(new Date().getFullYear());

/** Cosa il plugin ha visto: una voce per ogni RPC di ricerca. */
const calls: string[] = [];

const YEAR_FILTER: SearchFilter = {id: 'year', label: 'Anno', type: 'number', options: []};
const RANGE_FILTER: SearchFilter = {
  id: 'year',
  label: 'Anno',
  type: 'range',
  options: [
    {id: 'min', label: '2000'},
    {id: 'max', label: '2020'},
    {id: 'step', label: '1'},
  ],
};

let mockFilters: SearchFilter[] = [YEAR_FILTER];

jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {
    search: (pluginId: string, query: string, page?: number, filters?: Record<string, string>) => {
      calls.push(`${pluginId}|${query}|${page ?? 1}|${JSON.stringify(filters ?? {})}`);
      return Promise.resolve<{items: CatalogItem[]; hasMore: boolean}>({items: [], hasMore: false});
    },
    getSearchFilters: () => Promise.resolve(mockFilters),
  },
}));
jest.mock('../src/core/remote', () => ({attachRemoteText: () => {}, detachRemoteText: () => {}}));
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}}), removeEventListener: () => {}}),
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {SearchScreen} from '../src/search/SearchScreen';

const PLUGIN = {pluginId: 'plg', name: 'Plug', capabilities: ['catalog']} as PluginInfo;
const noop = () => {};

let r: TestRenderer.ReactTestRenderer | null = null;

/**
 * Il chip del pannello filtri con quella label («Filtri», «+», «−»). Un range
 * ha due stepper («Da» e «A»), quindi due «−» e due «+»: nell'ordine del tree
 * i loro chip sono Da−, Da+, A−, A+.
 */
function pressChip(label: string, nth = 0) {
  const nodes = r!.root.findAll(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
  const node = nodes[nth];
  expect(node).toBeDefined();
  act(() => {
    (node as TestRenderer.ReactTestInstance).props.onPress();
  });
}

/** Tutto il testo a schermo: da lì si legge il valore dello stepper. */
function texts(): string[] {
  const out: string[] = [];
  const walk = (i: TestRenderer.ReactTestInstance) => {
    if (typeof i.props?.children === 'string') {
      out.push(i.props.children);
    }
    i.children.forEach(c => {
      if (typeof c !== 'string') {
        walk(c);
      }
    });
  };
  walk(r!.root);
  return out;
}

/** Monta, aspetta la prima ricerca di «star» e apre il pannello filtri. */
async function mountWithPanel() {
  await act(async () => {
    r = TestRenderer.create(
      <SearchScreen plugin={PLUGIN} initialQuery="star" covered={false} onClose={noop} onOpenItem={noop} />,
    );
  });
  await act(async () => {
    jest.advanceTimersByTime(400);
  });
  act(() => pressChip('Filtri'));
}

/** Il repeat del D-pad: ~5 premi/s, la finestra del debounce mai chiusa. */
function repeat(label: string, times: number, nth = 0) {
  for (let i = 0; i < times; i++) {
    pressChip(label, nth);
    act(() => {
      jest.advanceTimersByTime(150);
    });
  }
}

/** Finestra del debounce chiusa: nessuna RPC in coda. */
async function settle() {
  await act(async () => {
    jest.advanceTimersByTime(500);
  });
}

describe('uno stepper al suo limite non cerca', () => {
  beforeEach(() => {
    calls.length = 0;
    mockFilters = [YEAR_FILTER];
    jest.useFakeTimers();
  });

  afterEach(() => {
    act(() => r?.unmount());
    r = null;
    jest.useRealTimers();
  });

  it("un '+' tenuto premuto sull'anno manda una ricerca, non una per premio", async () => {
    await mountWithPanel();
    expect(calls).toEqual(['plg|star|1|{}']);
    // Lo stepper parte vuoto: «es. <anno>».
    expect(texts()).toContain(`es. ${YEAR}`);

    // Il primo «+» cambia davvero il valore (assente → l'anno massimo); i
    // quattro seguenti clampa sullo stesso anno e non cambiano nulla.
    repeat('+', 5);
    await settle();

    expect(texts()).toContain(YEAR);
    expect(calls.filter(c => c.endsWith(`{"year":"${YEAR}"}`))).toHaveLength(1);
    expect(calls).toEqual(['plg|star|1|{}', `plg|star|1|{"year":"${YEAR}"}`]);
  });

  it('il primo "+" che cambia il valore cerca subito (non attende il debounce)', async () => {
    await mountWithPanel();
    calls.length = 0;
    pressChip('+');
    // Un cambio di filtri cerca a 0 ms: 10 ms bastano, i 350 del debounce no.
    await act(async () => {
      jest.advanceTimersByTime(10);
    });
    expect(calls).toEqual([`plg|star|1|{"year":"${YEAR}"}`]);
    await settle();
    expect(calls).toHaveLength(1);
  });

  it('"Da" di un range ai suoi bordi non cerca', async () => {
    mockFilters = [RANGE_FILTER];
    await mountWithPanel();
    calls.length = 0;

    repeat('+', 1); // lo → 2001: un cambio reale
    repeat('−', 1); // lo → 2000: intervallo pieno, il filtro cade
    repeat('−', 3); // lo è già al minimo: nessun cambio
    await settle();

    expect(calls).toEqual(['plg|star|1|{"year":"2001..2020"}', 'plg|star|1|{}']);
  });
});
