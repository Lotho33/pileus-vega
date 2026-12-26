// Regression: the details and player paths ask for page 1 of a browse only,
// so a season or folder the plugin paginates is cut at its first page: the
// episodes after it are unreachable ("Prossimo episodio" stops at the last one
// loaded), a Continue Watching row on that last episode is dropped as if the
// series were over, and a folder shows only its first page.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {FlatList} from 'react-native';
import {mycelium} from '../src/core/api';
import {browseAll} from '../src/core/browseAll';
import {GrpcError, GrpcStatus} from '../src/core/grpcWeb';
import {BrowseResponse, ContinueWatchingItem, DetailsResponse, EpisodeInfo} from '../src/gen/media';
import {hasNextEpisode, loadEpisodeNav, stepEpisode} from '../src/player/episodes';
import {CwAdvanceRequest, tryAdvanceContinueWatching} from '../src/player/cwAdvance';
import {requestFromCw} from '../src/player/session';
import {computeLayout} from '../src/home/layout';
import {BrowseScreen} from '../src/details/BrowseScreen';

// The focus tint animates on a timer the kepler jest setup keeps running
// past the end of the suite: the folder test must not leave one behind.
jest.mock('../src/components/Motion', () => ({
  ...jest.requireActual('../src/components/Motion'),
  FocusTint: () => null,
  useFocusScale: () => 1,
}));

const PER_PAGE = 50;
const TOTAL = 120;

/** The folder `dir` split into pages of PER_PAGE episodes, as a paging plugin answers it. */
const pageOf = (dir: string, page: number): BrowseResponse => {
  const n = Number(dir.slice(1)) || 1;
  const from = (page - 1) * PER_PAGE + 1;
  const to = Math.min(from + PER_PAGE - 1, TOTAL);
  const episodes: EpisodeInfo[] = [];
  for (let i = from; i <= to; i++) {
    episodes.push(
      EpisodeInfo.fromPartial({id: `e${n}-${i}`, title: `S${n} Ep ${i}`, seasonNumber: n, episodeNumber: i}),
    );
  }
  return BrowseResponse.fromPartial({episodes, hasMore: to < TOTAL});
};

const cwRow = (over: Partial<ContinueWatchingItem> = {}): ContinueWatchingItem =>
  ({
    pluginId: 'p',
    mediaId: '',
    parentId: 'show',
    navigationContext: 'Show',
    title: '',
    poster: '',
    progressTime: 300,
    totalTime: 1400,
    lastUpdated: '',
    rating: 0,
    genres: [],
    plot: '',
    year: 0,
    seasonNumber: 0,
    episodeNumber: 0,
    badge: '',
    ...over,
  } as ContinueWatchingItem);

const cwReq = (over: Partial<CwAdvanceRequest> = {}): CwAdvanceRequest => ({
  pluginId: 'p',
  seriesId: 'show',
  currentCwId: 'e1-50#ita',
  currentTitle: 'S1 Ep 50',
  seasonNumber: 1,
  episodeNumber: 50,
  knownSeasonIds: [],
  sourceLabel: 'ITA',
  showTitle: 'Show',
  seriesPoster: 'show.jpg',
  fallbackPoster: '',
  rating: 0,
  genres: [],
  plot: '',
  year: 0,
  ...over,
});

describe('a browse the plugin paginates', () => {
  let updates: Array<Record<string, unknown>>;
  let deletes: string[];
  let calls: string[];

  beforeEach(() => {
    updates = [];
    deletes = [];
    calls = [];
    jest.spyOn(mycelium, 'browse').mockImplementation(async (_p, dir, _c, page = 1) => {
      calls.push(`${dir}:${page}`);
      return pageOf(dir, page);
    });
    jest
      .spyOn(mycelium, 'getDetails')
      .mockResolvedValue(DetailsResponse.fromPartial({series: {seasons: [{directoryId: 's1', number: 1}] as never}}));
    jest.spyOn(mycelium, 'getStreams').mockImplementation(async (_p, id) => [{id: `${id}#ita`, label: 'ITA'}] as never);
    jest.spyOn(mycelium, 'updateProgress').mockImplementation(async r => {
      updates.push(r as Record<string, unknown>);
      return {} as never;
    });
    jest.spyOn(mycelium, 'deleteProgress').mockImplementation(async (_p, m) => {
      deletes.push(m);
      return {} as never;
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it('Continue Watching moves on from the last episode of page 1 instead of ending the row', async () => {
    expect(await tryAdvanceContinueWatching(cwReq())).toBe(true);
    expect(updates).toEqual([expect.objectContaining({mediaId: 'e1-51#ita', seasonNumber: 1, episodeNumber: 51})]);
    // Only the old row goes: the series is not over.
    expect(deletes).toEqual(['e1-50#ita']);
  });

  it('a resume deep in the season finds its episode, not the end of page 1', async () => {
    const nav = await loadEpisodeNav(
      requestFromCw(cwRow({mediaId: 'e1-80#ita', title: 'S1 Ep 80', seasonNumber: 1, episodeNumber: 80})),
    );
    expect(nav?.nav.episodes).toHaveLength(TOTAL);
    expect(nav?.nav.episodes[nav.nav.index].id).toBe('e1-80');
    expect(hasNextEpisode(nav?.nav)).toBe(true);
  });

  it('crossing into another season brings all of it, not its first page', async () => {
    const nav = {
      episodes: pageOf('s1', 1).episodes.map(e => ({
        id: e.id,
        title: e.title,
        thumb: '',
        episodeNumber: e.episodeNumber,
        seasonNumber: e.seasonNumber,
      })),
      index: 0,
      seasonIds: ['s1', 's2'],
      seasonIndex: 0,
      seriesPoster: '',
    };
    const next = await stepEpisode('p', nav, PER_PAGE + 10);
    expect(next?.seasonIndex).toBe(1);
    expect(next?.episodes).toHaveLength(TOTAL);
    expect(next?.index).toBe(0);
  });

  it('a plugin that repeats the same page stops instead of asking for page after page', async () => {
    jest.spyOn(mycelium, 'browse').mockImplementation(async () =>
      BrowseResponse.fromPartial({
        episodes: [EpisodeInfo.fromPartial({id: 'x1', title: 'Ep 1', seasonNumber: 1, episodeNumber: 1})],
        hasMore: true,
      }),
    );
    const nav = await loadEpisodeNav(
      requestFromCw(cwRow({mediaId: 'x1#ita', title: 'Ep 1', seasonNumber: 1, episodeNumber: 1})),
    );
    expect(nav?.nav.episodes).toHaveLength(1);
    expect(calls.length).toBeLessThanOrEqual(3);
  });

  it('a later page that fails keeps the episodes already read', async () => {
    jest.spyOn(mycelium, 'browse').mockImplementation(async (_p, dir, _c, page = 1) => {
      if (page > 1) {
        throw new GrpcError(GrpcStatus.UNAVAILABLE, 'giù');
      }
      return pageOf(dir, page);
    });
    const r = await browseAll('p', 's1');
    expect(r.episodes).toHaveLength(PER_PAGE);
    expect(r.hasMore).toBe(true);
    await expect(browseAll('p', 's1', {complete: true})).rejects.toBeInstanceOf(GrpcError);
  });

  it('Continue Watching never takes a cut season for a finished one', async () => {
    jest.spyOn(mycelium, 'browse').mockImplementation(async (_p, dir, _c, page = 1) => {
      if (page > 1) {
        throw new GrpcError(GrpcStatus.INTERNAL, 'errore');
      }
      return pageOf(dir, page);
    });
    await tryAdvanceContinueWatching(cwReq()).catch(() => {});
    expect(deletes).toEqual([]);
  });

  it('a first page that fails is still an error', async () => {
    jest.spyOn(mycelium, 'browse').mockRejectedValue(new GrpcError(GrpcStatus.UNAVAILABLE, 'giù'));
    await expect(browseAll('p', 's1')).rejects.toBeInstanceOf(GrpcError);
  });

  it('a folder longer than one page lists all of it', async () => {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
      tree = TestRenderer.create(
        <BrowseScreen
          pluginId="p"
          parentId="d1"
          title="Anime"
          L={computeLayout(1920, 1080)}
          onBack={() => {}}
          onOpen={() => {}}
          onPlay={() => {}}
        />,
      );
    });
    await act(async () => {});
    const list = tree.root.findAllByType(FlatList)[0];
    expect(list?.props.data).toHaveLength(TOTAL);
  });
});
