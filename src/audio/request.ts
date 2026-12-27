// Playing something to listen to, as pileus-player's openTvAudio and
// AudioController do: the server's first source (it puts first the format this
// device plays), a song with the ones around it as its queue, a podcast
// episode alone and from where it was left.

import {mycelium} from '../core/api';
import {isAudioType} from '../core/covers';
import type {CatalogItem, ContinueWatchingItem} from '../gen/media';
import {CardModel, catalogCard} from '../home/model';
import type {EpisodeEntry} from '../player/episodes';
import {emptyRequest, PlayRequest} from '../player/session';

/** The artist of a song, the show of a podcast episode. */
export function byLine(i: CatalogItem): string {
  const x = i.extra ?? {};
  return i.mediaType === 'podcast' ? x.show_title || x.author || '' : x.artist || '';
}

export function audioCard(pluginId: string, i: CatalogItem): CardModel {
  return {...catalogCard(pluginId, i, 'poster'), square: true, by: byLine(i) || undefined};
}

const isSongItem = (i: CatalogItem) => !i.isDir && i.mediaType === 'music';

const entry = (i: CatalogItem): EpisodeEntry => ({
  id: i.id,
  title: i.title,
  thumb: i.posterUrl,
  artist: byLine(i),
  episodeNumber: 0,
  seasonNumber: 0,
});

export async function audioRequest(
  pluginId: string,
  item: CatalogItem,
  among: CatalogItem[] = [],
  cw: ContinueWatchingItem[] = [],
): Promise<PlayRequest> {
  const sources = await mycelium.getStreams(pluginId, item.id);
  if (!sources.length) {
    throw new Error('nessuna sorgente disponibile');
  }
  const base = {
    pluginId,
    streamId: sources[0].id,
    sourceLabel: sources[0].label,
    title: item.title,
    poster: item.posterUrl,
    listen: isAudioType(item.mediaType),
    sources,
  };
  if (!isSongItem(item)) {
    const left = cw.find(c => c.pluginId === pluginId && (c.mediaId === item.id || c.mediaId === sources[0].id));
    return emptyRequest({
      ...base,
      parentId: item.showId || item.parentId,
      showTitle: byLine(item),
      plot: item.extra?.plot ?? '',
      startAt: left?.progressTime ?? 0,
    });
  }
  const songs = among.filter(isSongItem);
  const at = songs.findIndex(s => s.id === item.id);
  const queue = at < 0 ? [item] : songs;
  return emptyRequest({
    ...base,
    song: true,
    artist: byLine(item),
    nav: {
      episodes: queue.map(entry),
      index: Math.max(0, at),
      seasonIds: [],
      seasonIndex: 0,
      seriesPoster: item.posterUrl,
    },
  });
}

/** "3:05", "1:02:07"; '' when the plugin doesn't say. */
export function lengthOf(i: CatalogItem): string {
  const s = Math.floor(Number(i.extra?.duration) || 0);
  if (s <= 0) {
    return '';
  }
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
