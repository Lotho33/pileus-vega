// Web build: the home's neighbouring rows are built at rest and kept, so that
// up and down show a row instead of building it (src/home/useKeptRows.ts).
import React from 'react';
import {Platform} from 'react-native';
import TestRenderer, {act} from 'react-test-renderer';
import type {CatalogDef, CatalogItem, PluginInfo} from '../src/gen/media';

const mockKeys = new Set<any>();
/** Rows mounted now, by their first card: asleep or not; and every mount. */
const mockRows = new Map<string, any>();
const mockMounts: string[] = [];

jest.mock('../src/core/api', () => {
  const known: Record<string, unknown> = {
    getCatalog: async (_p: string, id: string) => ({
      items: Array.from({length: 12}, (_, k) => ({
        id: `${id}${k}`,
        title: `${id} ${k}`,
        mediaType: 'movie',
        posterUrl: 'https://example.invalid/p.png',
        extra: {},
      })) as unknown as CatalogItem[],
      hasMore: false,
    }),
    getSearchFilters: async () => [],
    getNewEpisodes: async () => [],
    prefetchDetails: () => {},
  };
  return {
    __esModule: true,
    mycelium: new Proxy(known, {get: (t, k) => (k in t ? t[String(k)] : async () => ({items: [], hasMore: false}))}),
  };
});

jest.mock('../src/home/CarouselRow', () => ({
  __esModule: true,
  captionBlock: (fs: number) => fs * 2.6 + 16,
  CarouselRow: (p: any) => {
    const {useEffect} = require('react');
    const id = p.cards[0].title.split(' ')[0];
    mockRows.set(id, p);
    useEffect(() => {
      mockMounts.push(id);
      return () => {
        mockRows.delete(id);
      };
    }, [id]);
    return null;
  },
}));

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: (f: unknown) => {
      mockKeys.add(f);
    },
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}}), removeEventListener: () => {}}),
    AppState: {currentState: 'active', addEventListener: () => {}, removeEventListener: () => {}},
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {PluginHome} from '../src/home/PluginHome';
import {computeLayout} from '../src/home/layout';

const L = computeLayout(1920, 1080);
const noop = () => {};
const plugin = {pluginId: 'p1', name: 'Plugin', capabilities: ['catalog']} as PluginInfo;
const catalogs = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({id, name: id, type: 'movie'})) as CatalogDef[];

let r: TestRenderer.ReactTestRenderer | null = null;
const os = Platform.OS;

async function home(web: boolean) {
  (Platform as any).OS = web ? 'web' : os;
  await act(async () => {
    r = TestRenderer.create(
      <PluginHome
        plugin={plugin}
        catalogs={catalogs}
        cw={[]}
        L={L}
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
  await rest(100);
}
const rest = async (ms: number) => {
  for (let t = 0; t < ms; t += 50) {
    await act(async () => {
      jest.advanceTimersByTime(50);
    });
  }
};
const key = (eventType: string, eventKeyAction = 0) =>
  act(() => [...mockKeys].forEach(f => f({eventType, eventKeyAction})));
const awake = () => [...mockRows].filter(([, p]) => !p.asleep).map(([id]) => id);

describe('home rows', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockKeys.clear();
    mockRows.clear();
    mockMounts.length = 0;
  });
  afterEach(() => {
    act(() => r?.unmount());
    r = null;
    (Platform as any).OS = os;
    jest.useRealTimers();
  });

  test('at rest the one below is built asleep; down wakes it, nothing is built', async () => {
    await home(true);
    expect([...mockRows.keys()]).toEqual(['a']);
    await rest(1500);
    expect(mockRows.get('b')?.asleep).toBe(true);
    expect(mockRows.get('b')?.takeFocus).toBe(false);
    const built = mockMounts.length;
    key('down');
    expect(awake()).toEqual(['b']);
    expect(mockRows.get('b')?.takeFocus).toBe(true);
    expect(mockMounts).toHaveLength(built);
    key('down', 1);
    key('up');
    expect(awake()).toEqual(['a']);
    expect(mockMounts).toHaveLength(built);
  });

  test('one either side at most', async () => {
    await home(true);
    for (let i = 0; i < 4; i++) {
      await rest(2000);
      key('down');
      key('down', 1);
    }
    await rest(3000);
    expect(awake()).toEqual(['e']);
    expect([...mockRows.keys()].sort()).toEqual(['d', 'e', 'f']);
  });

  test('held: rows gone by stay built, asleep; the last one wakes', async () => {
    await home(true);
    await rest(2500);
    const built = mockMounts.length;
    key('down');
    await rest(500);
    key('down');
    expect(awake()).toEqual([]);
    key('down', 1);
    expect(awake()).toHaveLength(1);
    expect(mockMounts.length).toBeLessThanOrEqual(built + 1);
  });

  test('elsewhere, one row at a time as before', async () => {
    await home(false);
    await rest(2500);
    expect([...mockRows.keys()]).toEqual(['a']);
  });
});
