// Regression: scrolling the episode window re-rendered the whole page bottom:
// every SeasonPill got a fresh inline onPress (so its memo never hit), the
// related row and its carousel re-rendered for an inline onExitUp, and the
// three useTVEventHandler calls took new handler identities, which makes
// kepler drop and re-register a native listener on every D-pad step.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {CatalogItem, EpisodeInfo, EpisodeNumbering, SeasonInfo, SeasonKind} from '../src/gen/media';
import {computeLayout} from '../src/home/layout';

const TOTAL = 100;

/** Counts how often the carousel of the related row renders. */
let mockCarouselRenders = 0;
/** Counts kepler TV listener registrations: the hook re-subscribes on a new
 * handler identity, exactly as Libraries/TV/useTVEventHandler does. */
const mockTV = {added: 0, removed: 0};

jest.mock('../src/home/CarouselRow', () => {
  const actual = jest.requireActual('../src/home/CarouselRow');
  const R = require('react');
  return {
    ...actual,
    CarouselRow: (p: any) => {
      mockCarouselRenders += 1;
      return R.createElement(actual.CarouselRow, p);
    },
  };
});

jest.mock('../src/core/api', () => {
  const eps: EpisodeInfo[] = Array.from({length: TOTAL}, (_, i) => ({
    id: `e${i}`,
    title: `Ep-${String(i + 1).padStart(3, '0')}`,
    episodeNumber: i + 1,
    seasonNumber: 1,
    thumbnailUrl: '',
    airDate: '',
    duration: 24,
    vote: 0,
    plot: '',
    showId: 's',
    parentId: 'd1',
    extra: {},
    episodeNumbering: 0,
  }));
  return {
    __esModule: true,
    mycelium: {browse: async () => ({items: [], episodes: eps, hasMore: false})},
  };
});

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
    useTVEventHandler: (h: any) =>
      R.useEffect(() => {
        mockTV.added += 1;
        return () => {
          mockTV.removed += 1;
        };
      }, [h]),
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
  title: 'Anime lungo',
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
  // A related title: the footer row is on the page.
  extra: {related: JSON.stringify([{id: 'r1', title: 'Relato', rel: 'SEQUEL'}])},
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
  episodeCount: TOTAL,
  overview: '',
  airDate: '',
  kind: SeasonKind.SEASON_KIND_SEASON,
  firstEpisode: 0,
  lastEpisode: 0,
});

const seasons: SeasonInfo[] = [season(1, 'd1'), season(2, 'd2')];

const isRow = (n: any) =>
  typeof n.props?.accessibilityLabel === 'string' && /^Ep-\d{3}$/.test(n.props.accessibilityLabel);
const rowIndex = (n: any) => Number(n.props.accessibilityLabel.slice(3)) - 1;

/** The first season pill's onPress: a new closure each render defeats memo(). */
const pillPress = (r: TestRenderer.ReactTestRenderer) =>
  r.root
    .findAll(n => n.props?.accessibilityLabel === 'Stagione 1' && typeof n.props.onPress === 'function')
    .map(n => n.props.onPress);

/** Waits for the season to land: the rows and the pills are what is measured. */
async function settleUntil(r: TestRenderer.ReactTestRenderer, done: () => boolean) {
  for (let i = 0; i < 20 && !done(); i++) {
    await act(async () => {
      await new Promise(resolve => setTimeout(() => resolve(undefined), 20));
    });
  }
  expect(done()).toBe(true);
}

/** The page keeps settling for a while after the rows appear (the season
 * landing, focus coming back). Waits for the counters below to stop moving,
 * so a late render of the page is not counted as churn from the D-pad steps. */
async function settleQuietly() {
  let prev = '';
  let stable = 0;
  for (let i = 0; i < 20 && stable < 3; i++) {
    const now = `${mockCarouselRenders}/${mockTV.added}/${mockTV.removed}`;
    stable = now === prev ? stable + 1 : 0;
    prev = now;
    await act(async () => {
      await new Promise(resolve => setTimeout(() => resolve(undefined), 30));
    });
  }
}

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
  await settleUntil(r, () => r.root.findAll(isRow).length > 0 && pillPress(r).length > 0);
  await settleQuietly();
  return r;
}

describe('episode window scrolling', () => {
  beforeEach(() => {
    mockCarouselRenders = 0;
    mockTV.added = 0;
    mockTV.removed = 0;
  });

  it('leaves the rest of the page alone while the window moves', async () => {
    const r = await mount();
    const pills = new Set(pillPress(r));
    expect(pills.size).toBe(1);
    // The page settles (the season arrives, the spinner goes away); from here
    // on, moving the window must not touch anything below it.
    const rendersAfterMount = mockCarouselRenders;
    const subsAfterMount = mockTV.added;
    const removalsAfterMount = mockTV.removed;

    // 20 steps of a held ↓: focus walks to the last mounted row, the window
    // follows (as seriesWindow.fix.test.tsx drives it).
    let deepest = 0;
    for (let step = 0; step < 20; step++) {
      const rows = r.root.findAll(isRow);
      const target = rows[rows.length - 1];
      deepest = Math.max(deepest, rowIndex(target));
      await act(async () => {
        target.props.onFocus();
      });
      pillPress(r).forEach(p => pills.add(p));
    }
    // The window really moved.
    expect(deepest).toBeGreaterThan(20);
    // One closure for the pill, no carousel re-render: the row below keeps
    // its cards while the window moves over it.
    expect(pills.size).toBe(1);
    expect(mockCarouselRenders).toBe(rendersAfterMount);
    // No listener churn per step. The page's handler is one identity, so 20
    // steps cost nothing; before the fix every step re-registered the three
    // handlers on the page (60 registrations, the audit's count). One late
    // render of the row underneath still lands here, which is why this is a
    // bound and not an exact count.
    expect(mockTV.added - subsAfterMount).toBeLessThanOrEqual(2);
    expect(mockTV.removed - removalsAfterMount).toBeLessThanOrEqual(2);
  });
});