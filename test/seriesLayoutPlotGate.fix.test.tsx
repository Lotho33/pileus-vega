// Closing «Trama» (PlotDialog) left the episode window ungated: the gate at
// SeriesLayout listed `covered || popup || download` but not `plotOpen`,
// while the related row below is told the dialog covers the page. The native
// engine reassigns focus when the dialog unmounts (that is what useFocusGate
// is for), and such a stray focus ran through epApi.focus(): it moved the
// window (setStart) and overwrote the remembered episode (lastEp).

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {CatalogItem, EpisodeInfo, EpisodeNumbering, SeasonInfo, SeasonKind} from '../src/gen/media';
import {computeLayout} from '../src/home/layout';

const TOTAL = 100;

// kepler gives Back to the newest handler first and stops at the first one
// that answers true, so the stand-in keeps that order.
const mockBacks: Array<() => boolean> = [];
const pressBack = () => {
  for (let i = mockBacks.length - 1; i >= 0; i--) {
    if (mockBacks[i]()) {
      return true;
    }
  }
  return false;
};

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

// No native focus engine and no animation: the window is driven by the focus
// events the test fires by hand.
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
    useKeplerBackHandler: () => ({
      addEventListener: (_: string, fn: () => boolean) => {
        mockBacks.push(fn);
        return {
          remove: () => {
            const i = mockBacks.indexOf(fn);
            if (i !== -1) {
              mockBacks.splice(i, 1);
            }
          },
        };
      },
    }),
    AppState: {currentState: 'active', addEventListener: noop, removeEventListener: noop},
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {
    get(target, prop) {
      return typeof prop === 'string' && prop in overrides ? (overrides as any)[prop] : Reflect.get(target, prop);
    },
    has(target, prop) {
      return (typeof prop === 'string' && prop in overrides) || prop in target;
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

// The overview is what makes the «Trama» chip appear.
const seasons: SeasonInfo[] = [
  {
    number: 1,
    label: '',
    directoryId: 'd1',
    posterUrl: '',
    year: 2020,
    episodeCount: TOTAL,
    overview: 'La trama della serie.',
    airDate: '',
    kind: SeasonKind.SEASON_KIND_SEASON,
    firstEpisode: 0,
    lastEpisode: 0,
  },
];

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
  await act(async () => {
    await new Promise(resolve => setTimeout(() => resolve(undefined), 80));
  });
  return r;
}

const mounted = (r: TestRenderer.ReactTestRenderer) =>
  Array.from(new Set(r.root.findAll(isRow).map(rowIndex))).sort((a, b) => a - b);

/** The chip row carrying that accessibilityLabel. */
const chip = (r: TestRenderer.ReactTestRenderer, label: string) =>
  r.root.findAll(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function')[0];

/** The window's last mounted row: what a stray focus lands on. */
const lastMountedRow = (r: TestRenderer.ReactTestRenderer) => {
  const rows = mounted(r);
  return r.root.findAll(n => isRow(n) && rowIndex(n) === rows[rows.length - 1])[0];
};

describe('series page: «Trama» closes without moving the episode window', () => {
  it('drops a stray focus event inside the settle window after Back', async () => {
    const r = await mount();
    expect(mounted(r).slice(0, 2)).toEqual([0, 1]);
    const before = mounted(r);

    await act(async () => {
      chip(r, 'Trama').props.onPress();
    });
    // The dialog is up over the page (its "Chiudi" bar).
    expect(chip(r, 'Chiudi')).toBeTruthy();

    // Back: the dialog's listener is the newest one.
    await act(async () => {
      pressBack();
    });
    expect(chip(r, 'Chiudi')).toBeFalsy();

    // The native engine reassigns focus while the dialog goes: that event
    // must not move the window nor the remembered episode.
    await act(async () => {
      lastMountedRow(r).props.onFocus();
    });
    expect(mounted(r)).toEqual(before);
  });

  it('still lets a focus event through once the settle window has passed', async () => {
    const r = await mount();
    const before = mounted(r);

    await act(async () => {
      chip(r, 'Trama').props.onPress();
    });
    await act(async () => {
      pressBack();
    });
    // SETTLE_MS (300) after the covering view went away.
    await act(async () => {
      await new Promise(resolve => setTimeout(() => resolve(undefined), 350));
    });

    await act(async () => {
      lastMountedRow(r).props.onFocus();
    });
    // The window follows focus again: the gate is not stuck shut.
    expect(mounted(r)).not.toEqual(before);
  });
});
