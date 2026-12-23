// Regression: a Continue Watching resume whose season number names no listed
// season must not silently fall back to the first season's list — that plays
// another episode with the same number, or places nothing at all.
import {mycelium} from '../src/core/api';
import {BrowseResponse, ContinueWatchingItem, DetailsResponse} from '../src/gen/media';
import {hasNextEpisode, loadEpisodeNav} from '../src/player/episodes';
import {requestFromCw} from '../src/player/session';

const ep = (id: string, s: number, n: number) => ({
  id,
  title: `S${s} Ep ${n}`,
  thumbnailUrl: `${id}.jpg`,
  seasonNumber: s,
  episodeNumber: n,
});

/** 10 episodes numbered 1..10 inside the season `n`. */
const num = (n: number) => String(n).padStart(2, '0');
const list = (n: number) =>
  BrowseResponse.fromPartial({episodes: Array.from({length: 10}, (_, i) => ep(`ep-s${n}-e${num(i + 1)}`, n, i + 1))});

const seasonDirs = [1, 2, 3].map(n => ({number: n, directoryId: `s${n}`}));

/** A Continue Watching row as the player writes it (its mediaId is the stream id). */
const row = (over: Partial<ContinueWatchingItem> = {}): ContinueWatchingItem =>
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

describe('resume from Continue Watching: which season the episode is in', () => {
  beforeEach(() => {
    jest.spyOn(mycelium, 'getDetails').mockResolvedValue(
      DetailsResponse.fromPartial({series: {seasons: seasonDirs as never}}),
    );
    jest
      .spyOn(mycelium, 'browse')
      .mockImplementation(async (_p, id) => list(Number(id.replace('s', ''))));
    jest.spyOn(mycelium, 'getStreams').mockImplementation(async (_p, id) => [{id: `${id}#ita`, label: 'ITA'}] as never);
  });
  afterEach(() => jest.restoreAllMocks());

  it('places the row in the season it names', async () => {
    const nav = await loadEpisodeNav(
      requestFromCw(row({mediaId: 'ep-s3-e05#ita', title: 'S3 Ep 5', seasonNumber: 3, episodeNumber: 5})),
    );
    expect(nav?.nav.seasonIndex).toBe(2);
    expect(nav?.nav.episodes[nav.nav.index].id).toBe('ep-s3-e05');
    expect(nav?.sourceLabel).toBe('ITA');
    expect(hasNextEpisode(nav?.nav)).toBe(true);
    // The season it names is all it takes: no walk over the others.
    expect(mycelium.browse).toHaveBeenCalledTimes(1);
  });

  it('an old row without a season number lands on the episode, not on season 1', async () => {
    const nav = await loadEpisodeNav(
      requestFromCw(row({mediaId: 'ep-s3-e05#ita', title: 'S3 Ep 5', seasonNumber: 0, episodeNumber: 5})),
    );
    expect(nav?.nav.seasonIndex).toBe(2);
    expect(nav?.nav.episodes[nav.nav.index].id).toBe('ep-s3-e05');
    expect(hasNextEpisode(nav?.nav)).toBe(true);
  });

  it('a season number the plugin no longer uses still finds the episode', async () => {
    // Renumbered seasons (a Specials block went in front): the row says 3,
    // GetDetails now answers 2 and 4, and season 2 also has an episode 5.
    (mycelium.getDetails as jest.Mock).mockResolvedValue(
      DetailsResponse.fromPartial({
        series: {seasons: [{number: 2, directoryId: 'd2'}, {number: 4, directoryId: 'd4'}] as never},
      }),
    );
    (mycelium.browse as jest.Mock).mockImplementation(async (_p, id) =>
      id === 'd2'
        ? BrowseResponse.fromPartial({episodes: Array.from({length: 5}, (_, i) => ep(`ep-old-0${i + 1}`, 2, i + 1))})
        : list(4),
    );
    const nav = await loadEpisodeNav(
      requestFromCw(row({mediaId: 'ep-s4-e05#ita', title: 'S4 Ep 5', seasonNumber: 3, episodeNumber: 5})),
    );
    expect(nav?.nav.seasonIndex).toBe(1);
    expect(nav?.nav.episodes[nav.nav.index].id).toBe('ep-s4-e05');
  });

  it('a flat series (no season listed) still places the row', async () => {
    (mycelium.getDetails as jest.Mock).mockResolvedValue(DetailsResponse.fromPartial({}));
    (mycelium.browse as jest.Mock).mockResolvedValue(list(1));
    const nav = await loadEpisodeNav(
      requestFromCw(row({mediaId: 'ep-s1-e10#ita', title: 'S1 Ep 10', seasonNumber: 0, episodeNumber: 10})),
    );
    expect(nav?.nav.episodes[nav.nav.index].id).toBe('ep-s1-e10');
    expect(nav?.nav.seasonIds).toEqual([]);
    expect(hasNextEpisode(nav?.nav)).toBe(false);
  });

  it('an episode that is nowhere leaves the player without a nav', async () => {
    const nav = await loadEpisodeNav(
      requestFromCw(row({mediaId: 'ep-s3-e99#ita', title: 'S3 Ep 99', seasonNumber: 3, episodeNumber: 99})),
    );
    expect(nav).toBeNull();
  });
});