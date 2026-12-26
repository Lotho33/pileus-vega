// Regression (audit A1): un plugin con tutte le sezioni nascoste nelle
// preferenze del profilo arriva a PluginHome con `catalogs = []`
// (applyCatalogPrefs filtra senza guardare l'ultima). L'`empty` del componente
// chiedeva `catalogs.length > 0`, quindi: nessun "Nessun contenuto",
// `onEmptyChange(false)` (la shell non lo avverte) e la riga cadeva sul ramo
// RowSkeleton — barre grigie per sempre, senza retry né focus.
//
// Il secondo caso è il controllo: una sola sezione a cui il server risponde
// vuota — quello il codice già lo gestisce.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {CatalogDef, PluginInfo} from '../src/gen/media';


const mockCatalogCalls: string[] = [];
const mockEmptyChanges: boolean[] = [];

jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: new Proxy(
    {
      getCatalog: async (_pluginId: string, catalogId: string, _page = 1) => {
        mockCatalogCalls.push(catalogId);
        return {items: [], hasMore: false};
      },
      // The "Nuovi episodi" row of the same plugin home reads this one.
      getNewEpisodes: async () => [],
    },
    // Anything else (prefetch, hero…): an empty answer.
    {get: (t: Record<string, unknown>, k: string) => (k in t ? t[k] : async () => ({items: [], hasMore: false}))},
  ),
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
const movies = [{id: 'movies', name: 'Film', type: 'movie'}] as CatalogDef[];

async function mount(catalogs: CatalogDef[]) {
  let r!: TestRenderer.ReactTestRenderer;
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
        onEmptyChange={(e: boolean) => {
          mockEmptyChanges.push(e);
        }}
      />,
    );
  });
  // Let the load effects land and the page settle.
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      jest.advanceTimersByTime(20);
    });
  }
  return r;
}

/** Skeleton boxes on screen: the page that never leaves "caricando". */
const skeletonCount = (r: TestRenderer.ReactTestRenderer) =>
  r.root.findAll(n => {
    const st = n.props.style;
    const list = Array.isArray(st) ? st : [st];
    return list.some(x => x && x.backgroundColor === '#1A1A2A');
  }).length;

const hasText = (r: TestRenderer.ReactTestRenderer, text: string) =>
  r.root.findAll(n => n.props.children === text).length > 0;

describe('un plugin con tutte le sezioni nascoste', () => {
  beforeEach(() => {
    mockCatalogCalls.length = 0;
    mockEmptyChanges.length = 0;
    // The app's own timers, but async act() drives itself with setImmediate.
    jest.useFakeTimers({doNotFake: ['setImmediate']});
  });
  afterEach(() => jest.useRealTimers());

  it('nessuna sezione visibile: "Nessun contenuto" e la shell avvertita', async () => {
    const r = await mount([]);
    // Nothing to load, so nothing loads: the page must not wait forever.
    expect(mockCatalogCalls.length).toBe(0);
    expect(mockEmptyChanges[mockEmptyChanges.length - 1]).toBe(true);
    expect(hasText(r, 'Nessun contenuto')).toBe(true);
    expect(skeletonCount(r)).toBe(0);
    await act(async () => r.unmount());
  });

  it('una sezione vuota: il caso già gestito resta "Nessun contenuto"', async () => {
    const r = await mount(movies);
    expect(mockCatalogCalls.length).toBeGreaterThan(0);
    expect(mockEmptyChanges[mockEmptyChanges.length - 1]).toBe(true);
    expect(hasText(r, 'Nessun contenuto')).toBe(true);
    expect(skeletonCount(r)).toBe(0);
    await act(async () => r.unmount());
  });
});