// «Continua a guardare»: the hero goes straight to the title's own backdrop,
// without the card's still blown up to the whole screen first.
import React from 'react';
import {Image} from 'react-native';
import TestRenderer, {act} from 'react-test-renderer';
import {ContinueWatchingItem, type CatalogDef, type PluginInfo} from '../src/gen/media';

const mockDetails: {current: (id: string) => Promise<unknown>} = {current: async () => ({})};
jest.mock('../src/core/api', () => {
  const known: Record<string, unknown> = {
    getCatalog: async () => ({items: [], hasMore: false}),
    getSearchFilters: async () => [],
    getNewEpisodes: async () => [],
    getDetails: (_: string, id: string) => mockDetails.current(id),
  };
  return {
    __esModule: true,
    mycelium: new Proxy(known, {get: (t, k) => (k in t ? t[String(k)] : async () => ({items: [], hasMore: false}))}),
  };
});
jest.mock('../src/home/CarouselRow', () => ({
  __esModule: true,
  captionBlock: (fs: number) => fs * 2.6 + 16,
  CarouselRow: () => null,
}));
const mockShown: string[] = [];
jest.mock('../src/home/Hero', () => {
  const actual = jest.requireActual('../src/home/Hero');
  return {
    ...actual,
    HeroFromStore: () => null,
    createHeroStore: () => {
      const store = actual.createHeroStore();
      return {
        ...store,
        set: (i: {background: string} | null) => {
          mockShown.push(i?.background ?? '');
          store.set(i);
        },
      };
    },
  };
});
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
const plugin = {pluginId: 'p1', name: 'Film', capabilities: ['catalog']} as PluginInfo;
const catalogs = [{id: 'movies', name: 'Film', type: 'movie'}] as CatalogDef[];
const STILL = 'https://example.invalid/still.jpg';
const FANART = 'https://example.invalid/fanart.jpg';

let r: TestRenderer.ReactTestRenderer | null = null;
const pass = async (ms: number) => {
  for (let t = 0; t < ms; t += 20) {
    await act(async () => {
      jest.advanceTimersByTime(20);
    });
  }
};
/** A title of its own each time: what is known of one is kept. */
async function home(id: string) {
  await act(async () => {
    r = TestRenderer.create(
      <PluginHome
        plugin={plugin}
        catalogs={catalogs}
        cw={[ContinueWatchingItem.fromPartial({pluginId: 'p1', mediaId: id, title: id, poster: STILL})]}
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
}
const movie = {movie: {fanartUrl: FANART, logoUrl: '', genres: [], plot: '', year: 0}};
const later = (ms: number, v: unknown) => new Promise(ok => setTimeout(() => ok(v), ms));

beforeEach(() => {
  mockShown.length = 0;
  jest.useFakeTimers();
  jest.spyOn(Image, 'prefetch').mockResolvedValue(true);
});
afterEach(() => {
  act(() => r?.unmount());
  r = null;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('i dettagli arrivano: solo lo sfondo vero', async () => {
  mockDetails.current = () => later(300, movie);
  await home('a');
  await pass(1500);
  expect(mockShown[mockShown.length - 1]).toBe(FANART);
  expect(mockShown).not.toContain(STILL);
});

test('dettagli lenti: la miniatura nel frattempo, poi lo sfondo vero', async () => {
  mockDetails.current = () => later(2000, movie);
  await home('b');
  await pass(1000);
  expect(mockShown[mockShown.length - 1]).toBe(STILL);
  await pass(1500);
  expect(mockShown[mockShown.length - 1]).toBe(FANART);
});

test('dettagli in errore: subito la miniatura', async () => {
  mockDetails.current = async () => {
    throw new Error('no');
  };
  await home('c');
  await pass(200);
  expect(mockShown[mockShown.length - 1]).toBe(STILL);
});
