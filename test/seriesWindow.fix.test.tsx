import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {CatalogItem, EpisodeInfo, EpisodeNumbering, SeasonInfo, SeasonKind} from '../src/gen/media';
import {computeLayout} from '../src/home/layout';

// The season comes from the mocked RPC: 100 episodes, an absolute-numbered
// anime folder. Titles are zero-padded so a match can't be a prefix of another.
const TOTAL = 100;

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
    // EPISODE_NUMBERING_UNSPECIFIED (0), read inside the factory only.
    episodeNumbering: 0,
  }));
  return {
    __esModule: true,
    mycelium: {browse: async () => ({items: [], episodes: eps, hasMore: false})},
  };
});

// No native focus engine here: the window is driven by the focus events the
// test fires by hand, and no animation may run outside act().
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
  extra: {},
  logoUrl: '',
  bannerUrl: '',
  logoMeta: undefined,
  rank: 0,
  badge: '',
  episodeNumbering: EpisodeNumbering.EPISODE_NUMBERING_UNSPECIFIED,
};

const seasons: SeasonInfo[] = [
  {
    number: 1,
    label: '',
    directoryId: 'd1',
    posterUrl: '',
    year: 2020,
    episodeCount: TOTAL,
    overview: '',
    airDate: '',
    kind: SeasonKind.SEASON_KIND_SEASON,
    firstEpisode: 0,
    lastEpisode: 0,
  },
];

/** An episode row: the only thing on the page carrying that accessibilityLabel. */
const isRow = (n: any) =>
  typeof n.props?.accessibilityLabel === 'string' && /^Ep-\d{3}$/.test(n.props.accessibilityLabel);
const rowIndex = (n: any) => Number(n.props.accessibilityLabel.slice(3)) - 1;

async function mount() {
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
  // The season is read with an RPC after the first render, and focusSoon
  // re-asks for focus 60 ms later: let both land inside act().
  await act(async () => {
    await new Promise(resolve => setTimeout(() => resolve(undefined), 80));
  });
  return r;
}

/** One entry per row: the label is on the row and on the views it hosts. */
const rowsOf = (r: TestRenderer.ReactTestRenderer) =>
  Array.from(new Set(r.root.findAll(isRow).map(rowIndex)))
    .sort((a, b) => a - b)
    .map(i => r.root.findAll(n => isRow(n) && rowIndex(n) === i)[0]);
const mounted = (r: TestRenderer.ReactTestRenderer) => rowsOf(r).map(rowIndex);

describe('series page episode window', () => {
  it('mounts only the window plus a margin, not the whole season', async () => {
    const r = await mount();
    const on = mounted(r);
    expect(on).toContain(0);
    // A folder of 100 episodes used to mount 100 focusable rows for a
    // 5-row window; the mount must not grow with the season.
    expect(on.length).toBeLessThanOrEqual(20);
    expect(on).not.toContain(TOTAL - 1);
    expect(on).not.toContain(50);
  });

  it('still reaches the last episode walking focus down', async () => {
    const r = await mount();
    let guard = 0;
    for (;;) {
      const on = mounted(r);
      expect(on.length).toBeLessThanOrEqual(20);
      if (on.includes(TOTAL - 1)) {
        break;
      }
      if (++guard > TOTAL) {
        throw new Error(`focus never reached the last episode; mounted: ${on.join(',')}`);
      }
      // ↓ on the row the window ends at: the native engine only ever hands
      // focus to a row that is mounted, so this is what a held ↓ does.
      const target = rowsOf(r)[rowsOf(r).length - 1];
      await act(async () => {
        target.props.onFocus();
      });
    }
    expect(mounted(r)).toContain(TOTAL - 1);
  });
});
