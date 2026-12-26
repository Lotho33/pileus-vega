// Regression: a season whose Browse failed once was rendered as a season with
// no episodes ("Nessun episodio disponibile.") and nothing on the page could
// read it again — the load effect depends on loadSeason, which only changes
// with `seasons` — and a switch onto a failing season wiped the list that was
// already on screen instead of leaving it with a notice.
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

const PAGES: Record<string, EpisodeInfo[]> = {d1: epsOf('d1', 10), d2: epsOf('d2', 10)};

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

// The popup is only its "play" here: what the page asks the player for.
jest.mock('../src/details/EpisodePopup', () => {
  const {createElement} = require('react');
  return {
    EpisodePopup: (p: any) =>
      createElement('Popup', {accessibilityLabel: 'Riproduci', onPress: () => p.onPlay('src', 'Fonte', 0, [])}),
  };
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
  episodeCount: 10,
  overview: '',
  airDate: '',
  kind: SeasonKind.SEASON_KIND_SEASON,
  firstEpisode: 0,
  lastEpisode: 0,
});

const oneSeason: SeasonInfo[] = [season(1, 'd1')];
const twoSeasons: SeasonInfo[] = [season(1, 'd1'), season(2, 'd2')];

const okBrowse = async (_pluginId: string, parentId: string) => ({
  items: [],
  episodes: PAGES[parentId] ?? [],
  hasMore: false,
});

const played: any[] = [];

// One identity per test: the seasons a page reads outlive the page (HomeScreen
// remounts it under the stack), so two tests sharing pluginId/directoryId would
// serve one test's season to the next.
let seq = 0;

function mount(seasons: SeasonInfo[]): TestRenderer.ReactTestRenderer {
  let r!: TestRenderer.ReactTestRenderer;
  const id = `p${++seq}`;
  act(() => {
    r = TestRenderer.create(
      <SeriesLayout
        pluginId={id}
        item={{...item, id: `show${seq}`}}
        series={undefined}
        seasons={seasons}
        L={computeLayout(1920, 1080)}
        cw={[]}
        onPlay={(q: any) => played.push(q)}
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
  return r;
}

async function settle() {
  await act(async () => {
    await new Promise(resolve => setTimeout(() => resolve(undefined), 80));
  });
}

/** The episode rows on screen, by title: a row's label sits on several nodes. */
const rowTitles = (r: TestRenderer.ReactTestRenderer) =>
  Array.from(
    new Set(
      r.root
        .findAll(
          n => typeof n.props?.accessibilityLabel === 'string' && /^(D1|D2) Ep-\d{2}$/.test(n.props.accessibilityLabel),
        )
        .map(n => n.props.accessibilityLabel as string),
    ),
  );

const shows = (r: TestRenderer.ReactTestRenderer, t: string) => r.root.findAll(n => n.props?.children === t).length > 0;

/** A control that could read the season again ("Riprova" is on several nodes). */
const canRetry = (r: TestRenderer.ReactTestRenderer) =>
  r.root.findAll(n => n.props?.accessibilityLabel === 'Riprova' && typeof n.props?.onPress === 'function').length > 0;

const press = (r: TestRenderer.ReactTestRenderer, label: string) => {
  const n = r.root.findAll(x => x.props?.accessibilityLabel === label)[0];
  act(() => {
    n.props.onPress();
  });
};

describe('a season that fails to load', () => {
  beforeEach(() => {
    mockBrowse.mockClear();
  });

  it('is not shown as an empty season, and can be read again once the plugin is back', async () => {
    // One season only: no pill strip to switch to, and its Browse is down.
    mockBrowse.mockRejectedValue(new Error('plugin timeout'));
    const r = mount(oneSeason);
    await settle();
    expect(mockBrowse.mock.calls.length).toBe(1);

    // A failure is not "this series has no episodes": the page says so and
    // offers the way to read it again.
    expect(rowTitles(r).length).toBe(0);
    expect(shows(r, 'Nessun episodio disponibile.')).toBe(false);
    expect(canRetry(r)).toBe(true);

    // The plugin is back up: pressing "Riprova" reads the season again.
    mockBrowse.mockImplementation(okBrowse);
    press(r, 'Riprova');
    await settle();
    expect(mockBrowse.mock.calls.length).toBe(2);
    expect(rowTitles(r).length).toBe(10);
    expect(canRetry(r)).toBe(false);
  });

  it('takes the other season off the screen with the notice, not "no episodes"', async () => {
    mockBrowse.mockImplementation((pluginId: string, parentId: string) =>
      parentId === 'd2' ? Promise.reject(new Error('plugin timeout')) : okBrowse(pluginId, parentId),
    );
    const r = mount(twoSeasons);
    await settle();
    expect(rowTitles(r).length).toBe(10);
    expect(rowTitles(r).every(t => t.startsWith('D1'))).toBe(true);

    // "Stagione 2" fails: the season 1 rows would pass for its episodes.
    press(r, 'Stagione 2');
    await settle();
    expect(rowTitles(r).length).toBe(0);
    expect(shows(r, 'Nessun episodio disponibile.')).toBe(false);
    expect(canRetry(r)).toBe(true);

    // "Riprova" reads the season that failed, and its rows come up.
    mockBrowse.mockImplementation(okBrowse);
    press(r, 'Riprova');
    await settle();
    expect(rowTitles(r).length).toBe(10);
    expect(rowTitles(r).every(t => t.startsWith('D2'))).toBe(true);
    expect(canRetry(r)).toBe(false);

    // And back on the cached season 1, still no notice.
    press(r, 'Stagione 1');
    await settle();
    expect(rowTitles(r).every(t => t.startsWith('D1'))).toBe(true);
    expect(canRetry(r)).toBe(false);
  });

  it('plays an episode with the season it belongs to while another one is loading', async () => {
    let fail!: (e: Error) => void;
    mockBrowse.mockImplementation((pluginId: string, parentId: string) =>
      parentId === 'd2' ? new Promise((_, no) => (fail = no)) : okBrowse(pluginId, parentId),
    );
    const r = mount(twoSeasons);
    await settle();
    press(r, 'Stagione 2');
    await settle();
    // Season 1 rows are still up (dimmed): one is opened, and only then does
    // season 2 fail behind the popup.
    press(r, 'D1 Ep-03');
    await settle();
    await act(async () => fail(new Error('plugin timeout')));
    await settle();
    played.length = 0;
    press(r, 'Riproduci');
    expect(played.length).toBe(1);
    const {title, seasonNumber, nav} = played[0];
    expect({
      title,
      seasonNumber,
      season: nav.seasonIds[nav.seasonIndex],
      next: nav.episodes[nav.index + 1]?.title,
    }).toEqual({
      title: 'D1 Ep-03',
      seasonNumber: 1,
      season: 'd1',
      next: 'D1 Ep-04',
    });
  });
});
