// What a playback needs and how it talks to mycelium: resolve with retries
// (playback_bloc.dart) and Continue Watching progress (UpdateProgress).

import {mycelium} from '../core/api';
import {updateProgress} from '../core/cwOffline';
import {isMusicPlugin} from '../core/covers';
import {GrpcError, GrpcStatus} from '../core/grpcWeb';
import type {ContinueWatchingItem, ResolveResponse, StreamSource} from '../gen/media';
import type {EpisodeNav} from './episodes';

/** Everything the player screen needs; built by the details pages and CW. */
export interface PlayRequest {
  pluginId: string;
  /** The chosen source; Continue Watching is keyed by it (media_id). */
  streamId: string;
  sourceLabel: string;
  /** Series id for episodes (CW parent_id), '' for movies. */
  parentId: string;
  /** Episode or movie title. */
  title: string;
  /** Show name for episodes (CW navigation_context). */
  showTitle: string;
  poster: string;
  /**
   * A landscape image of the title (its backdrop), for the phone's remote
   * when the episode has no still (RemotePlayerState.backdrop).
   */
  backdrop?: string;
  /** Music or a podcast: its cover stays on screen, there is no picture to play. */
  listen?: boolean;
  /** A song: `nav` is its queue, and it leaves no trace in Continue Watching. */
  song?: boolean;
  /** Who sings it, under the title. */
  artist?: string;
  plot: string;
  genres: string[];
  rating: number;
  year: number;
  seasonNumber: number;
  episodeNumber: number;
  /** Resume point in seconds. */
  startAt: number;
  isLive: boolean;
  /** Other sources of the same item (live: switch source in the player). */
  sources: StreamSource[];
  /**
   * A finished server-side download (its signed file_url): played as is,
   * no ResolveStream. streamId stays the download's source id, so the CW row
   * is keyed like the one a normal playback of the same title writes.
   */
  directUrl?: string;
  /**
   * The episode list around this one (previous/next episode, auto-advance).
   * Filled by the series page; a Continue Watching resume loads it in the
   * player (loadEpisodeNav).
   */
  nav?: EpisodeNav;
  /**
   * Started by a phone's remote control (core/remote.ts): playback moves
   * here straight away (take_over) instead of the "profilo in uso" prompt.
   */
  takeOver?: boolean;
}

export function emptyRequest(over: Partial<PlayRequest>): PlayRequest {
  return {
    pluginId: '',
    streamId: '',
    sourceLabel: '',
    parentId: '',
    title: '',
    showTitle: '',
    poster: '',
    plot: '',
    genres: [],
    rating: 0,
    year: 0,
    seasonNumber: 0,
    episodeNumber: 0,
    startAt: 0,
    isLive: false,
    sources: [],
    ...over,
  };
}

/** Resuming a Continue Watching card (its media_id is the stream id). */
export function requestFromCw(cw: ContinueWatchingItem): PlayRequest {
  const isEpisode = cw.seasonNumber > 0 || cw.episodeNumber > 0 || !!cw.parentId;
  return emptyRequest({
    pluginId: cw.pluginId,
    streamId: cw.mediaId,
    parentId: cw.parentId,
    title: cw.title,
    showTitle: isEpisode ? cw.navigationContext : '',
    poster: cw.poster,
    plot: cw.plot,
    genres: cw.genres,
    rating: cw.rating,
    year: cw.year,
    seasonNumber: cw.seasonNumber,
    episodeNumber: cw.episodeNumber,
    startAt: cw.progressTime,
  });
}

/** A song (a phone's "Guarda su TV" doesn't say so: its plugin does). */
export const isSong = (r: PlayRequest): boolean => !!r.song || (!r.isLive && isMusicPlugin(r.pluginId));

export const RETRY_DELAYS_MS = [2000, 5000, 10000];

/**
 * A live resolve can't wait the 90 s a VOD one does (core/api.ts): the node
 * may be down for good, and the player's failover has another source to try.
 * Same deadline as GetStreams, one retry instead of three.
 */
export const LIVE_RESOLVE_TIMEOUT_MS = 20000;
const LIVE_ATTEMPTS = 2;

/**
 * A VOD resolve keeps the 90 s of core/api.ts: that is how long mycelium lets
 * a plugin work on one, and slow sources do use it. A timeout is followed by
 * one last, shorter try, for a hiccup: mycelium cancels a resolve nobody waits
 * for any more, so that try starts over. A node that never answers costs two
 * minutes, not the whole ladder at 90 s a try (over six).
 */
export const VOD_LAST_TRY_TIMEOUT_MS = 30000;

export type ResolveFailure =
  | {kind: 'elsewhere'; message: string}
  | {kind: 'fatal'; message: string}
  | {kind: 'retry'; message: string};

/**
 * How a resolve error should be handled (same split as playback_bloc.dart).
 * `timedOut`: an earlier try had already timed out. A second timeout is the
 * node being dead, not a hiccup worth the whole ladder.
 */
export function classifyResolveError(e: unknown, timedOut = false): ResolveFailure {
  const message = e instanceof Error ? e.message : String(e);
  if (e instanceof GrpcError) {
    if (e.code === GrpcStatus.ABORTED) {
      return {kind: 'elsewhere', message};
    }
    if (e.code === GrpcStatus.DEADLINE_EXCEEDED && timedOut) {
      return {kind: 'fatal', message};
    }
    if (
      e.code === GrpcStatus.FAILED_PRECONDITION ||
      e.code === GrpcStatus.UNAUTHENTICATED ||
      e.code === GrpcStatus.PERMISSION_DENIED ||
      e.code === GrpcStatus.NOT_FOUND
    ) {
      return {kind: 'fatal', message};
    }
  }
  return {kind: 'retry', message};
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/**
 * ResolveStream with the Flutter app's backoff. `onRetry` reports the attempt;
 * `isCancelled` stops between attempts once the player is gone. A live request
 * gives up sooner: the screen waits on it and the failover is the faster way
 * out to a working node.
 */
export async function resolveWithRetry(
  req: PlayRequest,
  opts: {takeOver?: boolean; onRetry?: (attempt: number, of: number) => void; isCancelled: () => boolean},
): Promise<ResolveResponse> {
  const delays = req.isLive ? RETRY_DELAYS_MS.slice(0, LIVE_ATTEMPTS - 1) : RETRY_DELAYS_MS;
  let last: unknown;
  let timedOut = false;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    if (attempt > 0) {
      opts.onRetry?.(attempt, delays.length);
      await sleep(delays[attempt - 1]);
    }
    if (opts.isCancelled()) {
      throw new GrpcError(GrpcStatus.CANCELLED, 'annullato');
    }
    try {
      const r = await mycelium.resolveStream(
        {
          pluginId: req.pluginId,
          streamId: req.streamId,
          startPositionSec: req.isLive ? 0 : req.startAt,
          takeOver: !!opts.takeOver,
        },
        req.isLive ? {timeoutMs: LIVE_RESOLVE_TIMEOUT_MS} : timedOut ? {timeoutMs: VOD_LAST_TRY_TIMEOUT_MS} : {},
      );
      if (!r.resolvedUrl) {
        throw new GrpcError(GrpcStatus.FAILED_PRECONDITION, 'Stream non disponibile: URL non risolto.');
      }
      return r;
    } catch (e) {
      if (classifyResolveError(e, timedOut).kind !== 'retry') {
        throw e;
      }
      last = e;
      timedOut = timedOut || (e instanceof GrpcError && e.code === GrpcStatus.DEADLINE_EXCEEDED);
    }
  }
  throw last;
}

/** Below this the position isn't worth a CW entry. */
export const MIN_PROGRESS_SEC = 5;

/**
 * Sends the CW position. The full metadata goes with every call (the server
 * merges, so this is cheap) — simpler than tracking a "first beat".
 * Returns the device now playing instead, when the playback was taken over.
 */
export async function saveProgress(req: PlayRequest, position: number, duration: number): Promise<string | null> {
  if (req.isLive || isSong(req) || position < MIN_PROGRESS_SEC || duration <= 0) {
    return null;
  }
  const w = writeProgress(req, position, duration);
  lastSave = w.catch(() => null);
  return w;
}

let lastSave: Promise<unknown> = Promise.resolve();

/**
 * Settles once the latest progress write has: the player's final save runs
 * as it unmounts, after the screen closing it asked for the CW row.
 */
export function progressSettled(): Promise<unknown> {
  return new Promise(res => setTimeout(res, 0)).then(() => lastSave);
}

/**
 * The CW row as the title opens, at its resume point (0 for a fresh one),
 * as pileus-player's markStarted: the row is there (and up to date) at once,
 * not only after the first heartbeat — and a later save can't be the first
 * write. Same return as saveProgress.
 */
export async function markStarted(req: PlayRequest, duration: number): Promise<string | null> {
  if (req.isLive || isSong(req)) {
    return null;
  }
  return writeProgress(req, req.startAt, duration > 0 ? duration : 0);
}

// Queued for later when the server can't be reached (core/cwOffline).
async function writeProgress(req: PlayRequest, position: number, duration: number): Promise<string | null> {
  const r = await updateProgress({
    pluginId: req.pluginId,
    mediaId: req.streamId,
    parentId: req.parentId,
    currentPosition: Math.floor(position),
    totalDuration: Math.floor(duration),
    navigationContext: req.showTitle,
    title: req.title,
    poster: req.poster,
    rating: req.rating,
    genres: req.genres,
    plot: req.plot,
    year: req.year,
    seasonNumber: req.seasonNumber,
    episodeNumber: req.episodeNumber,
  });
  return r?.playbackElsewhere ? r.playingOn || 'un altro dispositivo' : null;
}

export function fmtClock(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
