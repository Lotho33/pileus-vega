// How each series counts its episodes, as the server last said
// (EpisodeNumbering in media.proto), keyed by plugin and series id — same as
// pileus-player's core/grpc/episode_numbering.dart.
//
// Noted where the answers come in (api.ts: details, catalog, Continue
// Watching, new episodes, calendar, downloads) and read where only the series
// is known: the player's subtitle and info panel, the progress it saves, the
// downloads it creates. In memory only: every screen that leads to an episode
// loads one of those answers first.

import {EpisodeNumbering} from '../gen/media';

export {EpisodeNumbering};

const byKey = new Map<string, EpisodeNumbering>();
// Noted from every answer that carries one, search pages included, and never
// cleared in production: bounded like api.ts' details cache, oldest first out.
const MAX_ENTRIES = 2000;
const key = (pluginId: string, seriesId: string) => `${pluginId}\u0000${seriesId}`;

function known(n: EpisodeNumbering | undefined): n is EpisodeNumbering {
  return n === EpisodeNumbering.EPISODE_NUMBERING_ABSOLUTE || n === EpisodeNumbering.EPISODE_NUMBERING_SEASONAL;
}

/** Remembers `n` for the series; UNSPECIFIED never overwrites a known value. */
export function noteNumbering(pluginId: string, seriesId: string, n: EpisodeNumbering | undefined) {
  if (known(n) && pluginId && seriesId) {
    const k = key(pluginId, seriesId);
    if (!byKey.has(k) && byKey.size >= MAX_ENTRIES) {
      byKey.delete(byKey.keys().next().value as string);
    }
    byKey.set(k, n);
  }
}

export function numberingOf(pluginId: string, seriesId: string): EpisodeNumbering {
  return byKey.get(key(pluginId, seriesId)) ?? EpisodeNumbering.EPISODE_NUMBERING_UNSPECIFIED;
}

/** `n` unless it's UNSPECIFIED, then what's known for the series. */
export function numberingOr(n: EpisodeNumbering | undefined, pluginId: string, seriesId: string): EpisodeNumbering {
  return known(n) ? n : numberingOf(pluginId, seriesId);
}

/** Tests only. */
export function clearNumberings() {
  byKey.clear();
}
