// Regression: HomeScreen's details stack is a single slot (only
// stack[stack.length - 1] is mounted), so opening a related title unmounts the
// series page and Back remounts it from scratch. The season cache lived in the
// component instance (useRef) and the mount always asked for season 0, so the
// user came back on season 1 with the list re-read over RPCs answered seconds
// before (and every other season read again on its first pill press).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {CatalogItem, EpisodeInfo, EpisodeNumbering, SeasonInfo, SeasonKind} from '../src/gen/media';
import {computeLayout} from '../src/home/layout';

// Two seasons, each answering Browse on two pages.
const epsOf = (parentId: string, n: number): EpisodeInfo[] =>
  Array.from({length: n}, (_, i) => ({
    id: `${parentId}-e${i}`,
    title: `${parentId.toUpperCase()} Ep-${String(i + 1).padStart(2, '0')}`,
    episodeNumber: i + 1,
    seasonNumber: parentId.endsWith('1') || parentId.endsWith('3') ? 1 : 2,
    thumbnailUrl: '',
    airDate: '',
    duration: 24,
    vote: 0,
    plot: '',
    showId: 's',
    parentId,
    extra: {},
    // EPISODE_NUMBERING_UNSPECIFIED (0).
    episodeNumbering: 0,
  }));

const PAGES: Record<string, EpisodeInfo[]> = {
  a1: epsOf('a1', 8),
  a2: epsOf('a2', 8),
  b1: epsOf('b1', 8),
  b2: epsOf('b2', 8),
  c1: epsOf('c1', 8),
  c2: epsOf('c2', 8),
};

const mockBrowse = jest.fn();
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {browse: (...a: unknown[]) => mockBrowse(...(a as [string, string, string, number]))},
}));

jest.mock('../src/core/motion', () => ({
  ...jest.requireActual('../src/core/motion'),
  motionOn: () => false,
}));

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const R = require('react');
  const noop = () => {};
  const overrides = {
    TVFocusGuideView: (props: any) => R.createElement(actual.View, props),
    useTVEventHandler: noop,
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: noop})}),
    AppState: {currentState: 'active', addEventListener: noop, removeEventListener: noop},
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {
    get(target, prop) {
      return prop in overrides ? (overrides as any)[prop] : Reflect.get(target, prop);
    },
    has(target, prop) {
      return prop in overrides || prop in target;
    },
  });
});

const {SeriesLayout} = require('../src/details/SeriesLayout');

const item = (id: string): CatalogItem => ({
  id,
  title: 'Serie',
  mediaType: 'series',
  posterUrl: '',
  year: 2020,
  rating: 0,
  isDir: false,
  providerId: 'p',
  showId: id,
  parentId: '',
  seasonNumber: 0,
  episodeNumber: 0,
  directStreamUrl: '',
  isExternal: false,
  extra: {},
  logoUrl: '',
  bannerUrl: '',
  logoMeta: undefined,
  rank: 0,
  badge: '',
  episodeNumbering: EpisodeNumbering.EPISODE_NUMBERING_UNSPECIFIED,
});

const season = (n: number, directoryId: string): SeasonInfo => ({
  number: n,
  label: '',
  directoryId,
  posterUrl: '',
  year: 2020,
  episodeCount: 8,
  overview: '',
  airDate: '',
  kind: SeasonKind.SEASON_KIND_SEASON,
  firstEpisode: 0,
  lastEpisode: 0,
});

/** Page 1 without a cursor, the others with it, as browseAll asks. */
mockBrowse.mockImplementation(async (_pluginId: string, parentId: string, _cursor?: string, page?: number) => {
  const p = page ?? 1;
  const all = PAGES[parentId] ?? [];
  const per = Math.ceil(all.length / 2);
  return {
    items: [],
    episodes: all.slice((p - 1) * per, p * per),
    hasMore: p * per < all.length,
  };
});

const page = (pluginId: string, itemId: string, dirs: [string, string]) => (
  <SeriesLayout
    pluginId={pluginId}
    item={item(itemId)}
    series={undefined}
    seasons={[season(1, dirs[0]), season(2, dirs[1])]}
    L={computeLayout(1920, 1080)}
    cw={[]}
    onPlay={() => {}}
    refocus={0}
    covered={false}
    canDownload={false}
    onBack={() => {}}
    onOpenRelated={() => {}}
    relatedRefocus={0}
    details={null}
    onToast={() => {}}
  />
);

async function mount(pluginId: string, itemId: string, dirs: [string, string]) {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(page(pluginId, itemId, dirs));
  });
  await settle();
  return r;
}

/** The season's RPCs and the focusSoon that follows them. */
async function settle() {
  await act(async () => {
    await new Promise(resolve => setTimeout(() => resolve(undefined), 80));
  });
}

const pressSeason = async (r: TestRenderer.ReactTestRenderer, label: string) => {
  const pill = r.root.findAll(n => n.props?.accessibilityLabel === label)[0];
  expect(pill).toBeTruthy();
  await act(async () => {
    pill.props.onPress();
  });
  await settle();
};

/** What HomeScreen does to the page under a pushed one: it is unmounted. */
async function drop(r: TestRenderer.ReactTestRenderer) {
  await act(async () => {
    r.unmount();
  });
}

const epRows = (r: TestRenderer.ReactTestRenderer) =>
  r.root
    .findAll(
      n => typeof n.props?.accessibilityLabel === 'string' && /^[A-Z]\d Ep-\d{2}$/.test(n.props.accessibilityLabel),
    )
    .map(n => n.props.accessibilityLabel as string);

describe('series page remounted by the details stack', () => {
  beforeEach(() => {
    mockBrowse.mockClear();
  });

  it('comes back on the season left, with no Browse read again', async () => {
    const first = await mount('pa', 'sa', ['a1', 'a2']);
    // Season 1 read on both of its pages.
    expect(mockBrowse.mock.calls.length).toBe(2);
    await pressSeason(first, 'Stagione 2');
    expect(mockBrowse.mock.calls.length).toBe(4);
    // What HomeScreen does when a related title is pushed: the page below is
    // unmounted, not kept alive.
    await drop(first);

    const back = await mount('pa', 'sa', ['a1', 'a2']);
    // Season 2 was read seconds ago: no RPC, and its rows are the ones up.
    expect(mockBrowse.mock.calls.length).toBe(4);
    const rows = epRows(back);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(t => t.startsWith('A2'))).toBe(true);
    // The season read before it survives too: no RPC on its pill either.
    await pressSeason(back, 'Stagione 1');
    expect(mockBrowse.mock.calls.length).toBe(4);
    expect(epRows(back).every(t => t.startsWith('A1'))).toBe(true);
    await drop(back);
  });

  it('keeps the cache and the season per series, not per page instance', async () => {
    const first = await mount('pb', 'sb', ['b1', 'b2']);
    await pressSeason(first, 'Stagione 2');
    expect(mockBrowse.mock.calls.length).toBe(4);
    await drop(first);
    // Another series opened in between: its own reads, opening on its own season 1.
    const other = await mount('pb', 'sc', ['c1', 'c2']);
    expect(mockBrowse.mock.calls.length).toBe(6);
    await pressSeason(other, 'Stagione 2');
    expect(mockBrowse.mock.calls.length).toBe(8);
    await drop(other);
    // Back on the first series: still on season 2, still nothing re-read.
    const back = await mount('pb', 'sb', ['b1', 'b2']);
    expect(mockBrowse.mock.calls.length).toBe(8);
    expect(epRows(back).every(t => t.startsWith('B2'))).toBe(true);
    // And the other one too, on the season it was left on.
    const back2 = await mount('pb', 'sc', ['c1', 'c2']);
    expect(mockBrowse.mock.calls.length).toBe(8);
    expect(epRows(back2).every(t => t.startsWith('C2'))).toBe(true);
    await drop(back);
    await drop(back2);
  });
});