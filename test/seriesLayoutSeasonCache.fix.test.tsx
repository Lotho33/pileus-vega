// Regression: loadSeason() walked every page of Browse() again on every
// season switch, so S1 → S2 → S1 → S2 → S1 repeated RPCs already answered
// seconds before (10 Browse calls for 3 seasons' worth of data). A season
// already loaded must be served from memory.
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
    seasonNumber: parentId === 'd1' ? 1 : 2,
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

const PAGES: Record<string, EpisodeInfo[]> = {d1: epsOf('d1', 8), d2: epsOf('d2', 8)};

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

const item: CatalogItem = {
  id: 'show1',
  title: 'Serie',
  mediaType: 'series',
  posterUrl: '',
  year: 2020,
  rating: 0,
  isDir: false,
  providerId: 'p',
  showId: 'show1',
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
};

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

const seasons: SeasonInfo[] = [season(1, 'd1'), season(2, 'd2')];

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

async function mount(): Promise<TestRenderer.ReactTestRenderer> {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(
      <SeriesLayout
        pluginId="p"
        item={item}
        series={undefined}
        seasons={seasons}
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
      />,
    );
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

describe('season switching', () => {
  beforeEach(() => {
    mockBrowse.mockClear();
  });

  it('serves a season already loaded instead of walking Browse again', async () => {
    const r = await mount();
    // The mount itself reads season 1, on both of its pages.
    expect(mockBrowse.mock.calls.length).toBe(2);
    await pressSeason(r, 'Stagione 2');
    expect(mockBrowse.mock.calls.length).toBe(4);
    // Back and forth between the two: no RPC left.
    await pressSeason(r, 'Stagione 1');
    await pressSeason(r, 'Stagione 2');
    await pressSeason(r, 'Stagione 1');
    expect(mockBrowse.mock.calls.length).toBe(4);
    // And season 1's rows are the ones back on screen.
    const titles = r.root
      .findAll(n => typeof n.props?.accessibilityLabel === 'string' && /^(D1|D2) Ep-\d{2}$/.test(n.props.accessibilityLabel))
      .map(n => n.props.accessibilityLabel as string);
    expect(titles.length).toBeGreaterThan(0);
    expect(titles.every(t => t.startsWith('D1'))).toBe(true);
  });
});