// Regression: the "season already read" branch of loadSeason() returned without
// bumping the response token, so a still-in-flight season answered after it and
// overwrote the cached list — the season-1 pill above season-2's rows (and its
// spinner never switched off, the branch never calling setLoading(false)).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {CatalogItem, EpisodeInfo, EpisodeNumbering, SeasonInfo, SeasonKind} from '../src/gen/media';
import {computeLayout} from '../src/home/layout';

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

/** Season 1 answers in two pages, as browseAll walks it. */
const pagedBrowse = async (_pluginId: string, parentId: string, _cursor?: string, page?: number) => {
  const p = page ?? 1;
  const all = PAGES[parentId] ?? [];
  const per = Math.ceil(all.length / 2);
  return {
    items: [],
    episodes: all.slice((p - 1) * per, p * per),
    hasMore: p * per < all.length,
  };
};

mockBrowse.mockImplementation(pagedBrowse);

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

async function settle() {
  await act(async () => {
    await new Promise(resolve => setTimeout(() => resolve(undefined), 80));
  });
}

const rowTitles = (r: TestRenderer.ReactTestRenderer) =>
  r.root
    .findAll(
      n => typeof n.props?.accessibilityLabel === 'string' && /^(D1|D2) Ep-\d{2}$/.test(n.props.accessibilityLabel),
    )
    .map(n => n.props.accessibilityLabel as string);

const spinnerOn = (r: TestRenderer.ReactTestRenderer) =>
  r.root.findAll(n => n.props?.accessibilityLabel === 'Caricamento').length > 0;

describe('a season switch onto a cached season', () => {
  beforeEach(() => {
    mockBrowse.mockClear();
  });

  it('keeps the cached season on screen when the in-flight season answers later', async () => {
    // The mount reads season 1 (d1), both of its pages.
    const r = await mount();
    expect(rowTitles(r).every(t => t.startsWith('D1'))).toBe(true);

    // Season 2's Browse is answered by hand, and never yet: it is still in
    // flight while the user switches back to season 1.
    let release!: (v: {items: []; episodes: EpisodeInfo[]; hasMore: boolean}) => void;
    const held = new Promise<{items: []; episodes: EpisodeInfo[]; hasMore: boolean}>(resolve => {
      release = resolve;
    });
    mockBrowse.mockImplementation((pluginId: string, parentId: string, cursor?: string, page?: number) =>
      parentId === 'd2' ? held : pagedBrowse(pluginId, parentId, cursor, page),
    );

    const pill = (label: string) => r.root.findAll(n => n.props?.accessibilityLabel === label)[0];
    act(() => {
      pill('Stagione 2').props.onPress();
    });
    await act(async () => {});
    expect(spinnerOn(r)).toBe(true);

    // Back onto season 1, already in memory: served at once, no RPC.
    const before = mockBrowse.mock.calls.length;
    act(() => {
      pill('Stagione 1').props.onPress();
    });
    await settle();
    expect(mockBrowse.mock.calls.length).toBe(before);
    expect(rowTitles(r).length).toBeGreaterThan(0);
    expect(rowTitles(r).every(t => t.startsWith('D1'))).toBe(true);

    // Season 2's answer finally lands: it must not touch what is on screen.
    act(() => {
      release({items: [], episodes: PAGES.d2, hasMore: false});
    });
    await settle();
    expect(rowTitles(r).length).toBeGreaterThan(0);
    expect(rowTitles(r).every(t => t.startsWith('D1'))).toBe(true);
    // The cached branch served the list, so nothing is still loading.
    expect(spinnerOn(r)).toBe(false);
  });

  it('keeps the cached season on screen when the in-flight season fails', async () => {
    const r = await mount();

    let fail!: (e: Error) => void;
    const held = new Promise<never>((_resolve, reject) => {
      fail = reject;
    });
    mockBrowse.mockImplementation((pluginId: string, parentId: string, cursor?: string, page?: number) =>
      parentId === 'd2' ? held : pagedBrowse(pluginId, parentId, cursor, page),
    );

    const pill = (label: string) => r.root.findAll(n => n.props?.accessibilityLabel === label)[0];
    act(() => {
      pill('Stagione 2').props.onPress();
    });
    await act(async () => {});

    act(() => {
      pill('Stagione 1').props.onPress();
    });
    await settle();
    expect(rowTitles(r).length).toBeGreaterThan(0);
    expect(rowTitles(r).every(t => t.startsWith('D1'))).toBe(true);

    // The failed season 2 must not empty the list nor claim the empty state.
    act(() => {
      fail(new Error('timeout'));
    });
    await settle();
    expect(rowTitles(r).length).toBeGreaterThan(0);
    expect(rowTitles(r).every(t => t.startsWith('D1'))).toBe(true);
    expect(r.root.findAll(n => n.props?.children === 'Nessun episodio disponibile.').length).toBe(0);
  });
});
