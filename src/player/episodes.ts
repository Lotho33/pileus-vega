// Episode navigation and skip markers for the player: the TV player's
// _resolveEpisodeAt / _resolveEpisodeListIfMissing (playback_screen/view.dart),
// episode_nav.dart, source_continuity.dart and models/skip_interval.dart.

import {mycelium} from '../core/api';
import {browseAll} from '../core/browseAll';
import type {BrowseResponse, ResolveResponse, StreamSource} from '../gen/media';
import {NEXT_NEVER, NextEpisodeSec} from '../core/autoplay';
import {episodeKindLabel} from '../core/episodeKind';
import {MAX_SEASON_WALK, matchEpisode} from './cwAdvance';
import {emptyRequest, PlayRequest} from './session';

export interface EpisodeEntry {
  id: string;
  title: string;
  thumb: string;
  episodeNumber: number;
  seasonNumber: number;
  /** "Filler" / "Riassunto" (episodeKindLabel), absent when not known. */
  kind?: string;
  /** The episode's own, for the player's info panel. */
  plot?: string;
  airDate?: string;
  /** Songs: who sings it. */
  artist?: string;
}

/** Where an episode sits: its season's list, and the series' seasons. */
export interface EpisodeNav {
  episodes: EpisodeEntry[];
  index: number;
  /** Season directory ids, in order ([] = only this list). */
  seasonIds: string[];
  seasonIndex: number;
  /** Series cover/poster, for episodes without a still. */
  seriesPoster: string;
}

// From player_tuning.dart.
export const NEXT_BANNER_WINDOW_SEC = 30;
/** Seconds of the ending (an `ed` marker) played before moving on. */
export const OUTRO_COUNTDOWN_SEC = 20;
/** How close to the end the file counts as finished. */
const FILE_END_SEC = 0.5;
export const MIN_DURATION_FOR_END_LOGIC_SEC = 60;
export const CW_ROLL_FORWARD = 0.9;
export const CW_DROP = 0.95;
/** Resume point of a rolled-forward CW row: past most recaps/logo stings. */
export const ROLL_FORWARD_START_SEC = 31;

/**
 * Episodes first, items as fallback: mycelium routes media tagged as an
 * episode into `episodes`, everything else into `items`.
 */
export function episodesOf(r: BrowseResponse): EpisodeEntry[] {
  if (r.episodes.length) {
    return r.episodes.map(e => ({
      id: e.id,
      title: e.title,
      thumb: e.thumbnailUrl,
      episodeNumber: e.episodeNumber,
      seasonNumber: e.seasonNumber,
      kind: episodeKindLabel(e.extra?.filler),
      plot: e.plot,
      airDate: e.airDate,
    }));
  }
  return r.items
    .filter(i => !i.isDir)
    .map(i => ({
      id: i.id,
      title: i.title,
      thumb: i.posterUrl,
      episodeNumber: i.episodeNumber,
      seasonNumber: i.seasonNumber,
      kind: episodeKindLabel(i.extra?.filler),
    }));
}

export const hasNextEpisode = (n?: EpisodeNav) =>
  !!n && n.index >= 0 && (n.index + 1 < n.episodes.length || n.seasonIndex + 1 < n.seasonIds.length);

export const hasPrevEpisode = (n?: EpisodeNav) => !!n && n.index >= 0 && (n.index > 0 || n.seasonIndex > 0);

/** The next one in this same season (no browse needed), if any. */
export const sameSeasonNext = (n?: EpisodeNav): EpisodeEntry | undefined =>
  n && n.index >= 0 ? n.episodes[n.index + 1] : undefined;

/**
 * The nav moved to episode `wanted` of the current list, crossing into the
 * previous season's last episode or the next season's first one. null when
 * there's nothing there.
 */
export async function stepEpisode(pluginId: string, nav: EpisodeNav, wanted: number): Promise<EpisodeNav | null> {
  if (wanted >= 0 && wanted < nav.episodes.length) {
    return {...nav, index: wanted};
  }
  const seasonIndex = wanted < 0 ? nav.seasonIndex - 1 : nav.seasonIndex + 1;
  if (seasonIndex < 0 || seasonIndex >= nav.seasonIds.length) {
    return null;
  }
  const episodes = episodesOf(await browseAll(pluginId, nav.seasonIds[seasonIndex]));
  if (!episodes.length) {
    return null;
  }
  return {
    ...nav,
    episodes,
    seasonIndex,
    index: wanted < 0 ? episodes.length - 1 : 0,
  };
}

/** The source labelled `label` (case-insensitive), else the first one. */
export function pickSourceByLabel(sources: StreamSource[], label: string): StreamSource | undefined {
  const l = label.toLowerCase();
  return (l && sources.find(s => s.label.toLowerCase() === l)) || sources[0];
}

/** The episode has no source: the player opens its page instead. */
export class NoSourceError extends Error {
  constructor() {
    super('Nessuna fonte disponibile per questo episodio.');
    this.name = 'NoSourceError';
  }
}

/**
 * The request for the episode `nav` points at, on the source with the same
 * label as the one playing (same language across a binge). `known` skips
 * GetStreams (a prefetched episode). Throws NoSourceError when the episode
 * has no source.
 */
export async function requestForEpisode(
  cur: PlayRequest,
  nav: EpisodeNav,
  known?: StreamSource[],
): Promise<PlayRequest> {
  const ep = nav.episodes[nav.index];
  const sources = known ?? (await mycelium.getStreams(cur.pluginId, ep.id));
  const src = pickSourceByLabel(sources, cur.sourceLabel);
  if (!src) {
    throw new NoSourceError();
  }
  return emptyRequest({
    ...cur,
    streamId: src.id,
    sourceLabel: src.label,
    title: episodeTitle(ep, cur.showTitle),
    artist: ep.artist,
    poster: ep.thumb || nav.seriesPoster || cur.poster,
    seasonNumber: ep.seasonNumber || cur.seasonNumber,
    episodeNumber: ep.episodeNumber,
    startAt: 0,
    sources,
    nav,
    directUrl: undefined,
  });
}

// episode_prefetch.dart / player_tuning.dart.
export const PREFETCH_THRESHOLD = 0.8;
const PREFETCH_RESOLVE_TIMEOUT_MS = 25000;
/** A resolved URL older than this may have expired: resolve again. */
const PREFETCH_MAX_AGE_MS = 10 * 60 * 1000;

export interface PrefetchedEpisode {
  mediaId: string;
  sources: StreamSource[];
  /** The source the next request will pick (same label as now). */
  streamId: string;
  resolved: ResolveResponse;
  at: number;
}

/**
 * Past 80% of an episode, the next one of the season is looked up and
 * resolved in the background, so "Prossimo episodio" / auto-advance open it
 * without the resolve wait. Any failure just leaves nothing cached: the
 * switch then resolves as usual.
 */
export class EpisodePrefetcher {
  private busy = false;
  private gen = 0;
  private cached: PrefetchedEpisode | null = null;
  // maybeStart() runs on every timeupdate (~4 a second), and it is only stopped
  // by a *cached* episode: an episode with no sources, or a resolve that fails,
  // would be asked for again on the next tick, for the rest of the episode. One
  // lookup per episode: the switch then resolves as usual, with the wait.
  private attempted: string | null = null;

  maybeStart(pluginId: string, position: number, duration: number, next: EpisodeEntry | undefined, label: string) {
    if (this.busy || !next || this.cached?.mediaId === next.id || this.attempted === next.id) {
      return;
    }
    if (duration <= MIN_DURATION_FOR_END_LOGIC_SEC || position / duration < PREFETCH_THRESHOLD) {
      return;
    }
    this.attempted = next.id;
    this.run(pluginId, next.id, label);
  }

  private async run(pluginId: string, mediaId: string, label: string) {
    const gen = ++this.gen;
    this.busy = true;
    try {
      const sources = await mycelium.getStreams(pluginId, mediaId);
      const src = pickSourceByLabel(sources, label);
      if (gen !== this.gen || !src) {
        return;
      }
      const resolved = await mycelium.resolveStream(
        {pluginId, streamId: src.id, startPositionSec: 0, takeOver: false},
        {timeoutMs: PREFETCH_RESOLVE_TIMEOUT_MS},
      );
      if (gen !== this.gen || !resolved.resolvedUrl) {
        return;
      }
      this.cached = {
        mediaId,
        sources,
        streamId: src.id,
        resolved,
        at: Date.now(),
      };
    } catch {
      // Nothing cached: the switch resolves as usual.
    } finally {
      if (gen === this.gen) {
        this.busy = false;
      }
    }
  }

  /** The prefetched episode `mediaId`, if it's there and still fresh. */
  take(mediaId: string): PrefetchedEpisode | null {
    const c = this.peek(mediaId);
    if (!c) {
      return null;
    }
    this.cached = null;
    return c;
  }

  /**
   * The same, without consuming it: the 90% roll-forward only needs the stream
   * id for the Continue Watching row, and taking it would leave the switch to
   * resolve from scratch.
   */
  peek(mediaId: string): PrefetchedEpisode | null {
    const c = this.cached;
    return c && c.mediaId === mediaId && Date.now() - c.at <= PREFETCH_MAX_AGE_MS ? c : null;
  }

  clear() {
    this.gen++;
    this.busy = false;
    this.cached = null;
    this.attempted = null;
  }
}

export function episodeTitle(ep: EpisodeEntry, show: string): string {
  return ep.title || (ep.episodeNumber > 0 ? `Episodio ${ep.episodeNumber}` : show);
}

/**
 * The stream id a rolled-forward CW row for `next` should carry: its source
 * with the label playing now, so resuming it keeps the language. Falls back
 * to the bare episode id.
 */
export async function streamIdForNext(pluginId: string, next: EpisodeEntry, label: string): Promise<string> {
  try {
    return pickSourceByLabel(await mycelium.getStreams(pluginId, next.id), label)?.id || next.id;
  } catch {
    return next.id;
  }
}

/**
 * The episode list for a request that came without one (a Continue Watching
 * resume): the series' seasons from GetDetails(parent), the season holding the
 * episode, the episode itself. Also recovers the sources and the label of the
 * one playing (CW only stores the stream id): the player offers the other
 * languages, and the next episode keeps this one.
 * null when it can't be placed.
 *
 * The row's season number can be missing (an old row, a plugin whose episode
 * rows carry no season_number) or stale (the plugin renumbered the seasons):
 * the other seasons are searched then, with cwAdvance's own rules, instead of
 * falling back to the first season's list — which would play another episode
 * carrying the same number, or nothing at all.
 */
export async function loadEpisodeNav(
  req: PlayRequest,
): Promise<{nav: EpisodeNav; sourceLabel: string; sources: StreamSource[]} | null> {
  if (req.isLive || req.nav || !req.parentId || req.episodeNumber <= 0) {
    return null;
  }
  const details = await mycelium.getDetails(req.pluginId, req.parentId);
  const seasons = details.series?.seasons ?? [];
  /** Season directory ids, in order ([] = a flat list straight off the parent). */
  const seasonIds = seasons.map(s => s.directoryId);
  const dirs = seasonIds.length ? seasonIds : [req.parentId];
  // The season the row names first when it is there, then the others.
  const order = dirs.map((_, i) => i);
  const named = seasons.findIndex(s => s.number === req.seasonNumber);
  if (named >= 0) {
    order.splice(named, 1);
    order.unshift(named);
  }
  const match = {
    currentCwId: req.streamId,
    currentTitle: req.title,
    seasonNumber: req.seasonNumber,
    episodeNumber: req.episodeNumber,
  };
  const lists = new Map<number, EpisodeEntry[]>();
  const list = async (i: number) => {
    if (!lists.has(i)) {
      lists.set(i, episodesOf(await browseAll(req.pluginId, dirs[i])));
    }
    return lists.get(i) as EpisodeEntry[];
  };
  // What to try, in order: the season the row names by its numbers (one browse,
  // the usual case); otherwise the row's id and title, which place the episode
  // however the plugin renumbered — matchEpisode with episodeNumber 0 skips the
  // numbers — and finally the numbers over every season, as cwAdvance does.
  const tries: Array<{si: number; numbers: boolean}> = named >= 0 ? [{si: named, numbers: true}] : [];
  for (const numbers of [false, true]) {
    for (const si of order.slice(0, MAX_SEASON_WALK)) {
      tries.push({si, numbers});
    }
  }
  let found: {seasonIndex: number; episodes: EpisodeEntry[]; index: number} | null = null;
  for (const t of tries) {
    const episodes = await list(t.si);
    const index = matchEpisode(episodes, t.numbers ? match : {...match, episodeNumber: 0});
    if (index >= 0) {
      found = {seasonIndex: t.si, episodes, index};
      break;
    }
  }
  if (!found) {
    return null;
  }
  const {episodes, index, seasonIndex} = found;
  let sourceLabel = req.sourceLabel;
  let sources = req.sources;
  if (!sources.length) {
    try {
      sources = await mycelium.getStreams(req.pluginId, episodes[index].id);
      sourceLabel = sourceLabel || (sources.find(s => s.id === req.streamId)?.label ?? '');
    } catch {
      // Best effort: the next episode then plays its first source.
    }
  }
  const seriesPoster = details.item?.extra?.cover_url || details.item?.posterUrl || '';
  return {
    nav: {episodes, index, seasonIds, seasonIndex, seriesPoster},
    sourceLabel,
    sources,
  };
}

// ── Skip markers ─────────────────────────────────────────────────────────

export type SkipType = 'op' | 'ed' | 'recap';

export interface SkipInterval {
  type: SkipType;
  start: number;
  end: number;
}

export const SKIP_LABELS: Record<SkipType, string> = {
  op: 'Salta sigla',
  ed: 'Salta ending',
  recap: 'Salta recap',
};

/**
 * The `extra.skip_times` JSON mycelium attaches to a resolved stream
 * (AniSkip-style intro/outro/recap markers). Bad entries are dropped.
 */
export function parseSkipTimes(json: string | undefined): SkipInterval[] {
  if (!json) {
    return [];
  }
  let list: unknown;
  try {
    list = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) {
    return [];
  }
  const out: SkipInterval[] = [];
  for (const r of list) {
    const type = r?.skipType;
    const start = Number(r?.interval?.startTime);
    const end = Number(r?.interval?.endTime);
    if (
      (type === 'op' || type === 'ed' || type === 'recap') &&
      Number.isFinite(start) &&
      Number.isFinite(end) &&
      end > start
    ) {
      out.push({type, start, end});
    }
  }
  return out;
}

/**
 * The interval covering `pos`, ending a second early so the button doesn't
 * flash on for the last tick only to come back on the next one.
 */
export function activeSkip(intervals: SkipInterval[], pos: number): SkipInterval | null {
  return intervals.find(i => pos >= i.start && pos < i.end - 1) ?? null;
}

/**
 * The "Prossimo episodio" countdown at `pos` (next_episode_countdown.dart).
 * Two things start it: the ending, counting OUTRO_COUNTDOWN_SEC of playback
 * from the start of the `ed` marker (pausing pauses it; an ending shorter
 * than that just plays on), and the last NEXT_BANNER_WINDOW_SEC of the file.
 * The shorter one is shown. `dismissed` (banner closed): hidden, and the
 * ending no longer advances — the end of the file still does.
 * `nextSec` is the profile's choice (core/autoplay.ts): its seconds replace
 * both times; NEXT_NEVER offers the episode (`manual`) where the countdown
 * would be, and never advances, not even at the end of the file.
 * The caller checks there is a next episode and the duration is long enough.
 */
export function nextEpisodeTick(
  pos: number,
  duration: number,
  skips: SkipInterval[],
  dismissed = false,
  nextSec: NextEpisodeSec = null,
): {bannerSecs: number | null; advance: boolean; manual?: boolean} {
  const remaining = duration - pos;
  const ed = activeSkip(skips, pos);
  if (nextSec === NEXT_NEVER) {
    const offered = !dismissed && (ed?.type === 'ed' || remaining <= NEXT_BANNER_WINDOW_SEC);
    return {bannerSecs: null, advance: false, manual: offered};
  }
  if (remaining <= FILE_END_SEC) {
    return {bannerSecs: null, advance: true};
  }
  const outroSec = nextSec ?? OUTRO_COUNTDOWN_SEC;
  const outroLeft = ed?.type === 'ed' ? Math.max(0, Math.ceil(outroSec - (pos - ed.start))) : null;
  if (outroLeft === 0 && !dismissed) {
    return {bannerSecs: null, advance: true};
  }
  if (dismissed) {
    return {bannerSecs: null, advance: false};
  }
  const candidates = [
    ...(remaining <= (nextSec ?? NEXT_BANNER_WINDOW_SEC) ? [Math.ceil(remaining)] : []),
    ...(outroLeft !== null ? [outroLeft] : []),
  ];
  return {
    bannerSecs: candidates.length ? Math.min(...candidates) : null,
    advance: false,
  };
}
