// Something played by ear: a song or a podcast episode (pileus-player's
// features/audio/audio_track.dart). Built from any card the server sends; the
// plugins put in `extra` what CatalogItem has no field for (artist, duration
// in seconds, air_date, show_title, radio_id).

import {CatalogItem, ContinueWatchingItem, PluginInfo} from '../gen/media';

export interface AudioTrack {
  pluginId: string;
  id: string;
  title: string;
  /** The artist of a song, the show of an episode. */
  subtitle: string;
  cover: string;
  podcast: boolean;
  /** Seconds; 0 = unknown. */
  duration: number;
  /** Episode: its show, its date (ISO) and its notes. */
  showId: string;
  airDate: string;
  notes: string;
  /** A directory of similar songs, to go on with after this one. */
  radioId: string;
  extra: {[k: string]: string};
}

export type AudioKind = 'music' | 'podcast';

const asKind = (t: string): AudioKind | null => (t === 'music' || t === 'podcast' ? t : null);

// What each plugin turned out to be, for whoever only has its id.
const known = new Map<string, AudioKind | null>();

/** What a plugin is for: its declared capability, else what all its catalogs hold. */
export function pluginAudioKind(p: PluginInfo): AudioKind | null {
  const caps = p.capabilities ?? [];
  const said = caps.includes('music') ? 'music' : caps.includes('podcast') ? 'podcast' : null;
  let kind: AudioKind | null = said;
  if (!said && p.catalogs?.length) {
    const first = asKind(p.catalogs[0].type);
    kind = first && p.catalogs.every(c => c.type === first) ? first : null;
  }
  known.set(p.pluginId, kind);
  return kind;
}

/** `mediaType` when the item says it, else what its plugin is for. */
export function audioKindOf(pluginId: string, mediaType = ''): AudioKind | null {
  return mediaType ? asKind(mediaType) : known.get(pluginId) ?? null;
}

const first = (...v: (string | undefined)[]) => v.find(s => !!s) ?? '';

/** `show`: the page an episode was listed on, for a plugin that doesn't repeat its name and cover. */
export function trackOf(pluginId: string, i: CatalogItem, show?: CatalogItem): AudioTrack {
  const x = i.extra ?? {};
  const podcast = i.mediaType === 'podcast';
  return {
    pluginId,
    id: i.id,
    title: i.title,
    subtitle: podcast ? first(x.show_title, show?.title, x.author) : first(x.artist, show?.extra?.artist, x.plot),
    cover: first(i.posterUrl, show?.posterUrl),
    podcast,
    duration: Number(x.duration) || 0,
    showId: podcast ? first(i.showId, i.parentId, show?.id) : '',
    airDate: x.air_date ?? '',
    notes: podcast ? x.plot ?? '' : '',
    radioId: x.radio_id ?? '',
    extra: x,
  };
}

export function trackFromCw(i: ContinueWatchingItem): AudioTrack {
  return {
    pluginId: i.pluginId,
    id: i.mediaId,
    title: i.title,
    subtitle: i.navigationContext,
    cover: i.poster,
    podcast: true,
    duration: i.totalTime,
    showId: i.parentId,
    airDate: '',
    notes: i.plot,
    radioId: '',
    extra: {},
  };
}

/** Back to a card, for the rows and the favourites. */
export function trackItem(t: AudioTrack): CatalogItem {
  const extra: {[k: string]: string} = {...t.extra};
  if (t.subtitle) {
    extra[t.podcast ? 'show_title' : 'artist'] = t.subtitle;
  }
  if (t.duration) {
    extra.duration = String(Math.round(t.duration));
  }
  if (t.notes) {
    extra.plot = t.notes;
  }
  return CatalogItem.fromPartial({
    id: t.id,
    title: t.title,
    posterUrl: t.cover,
    mediaType: t.podcast ? 'podcast' : 'music',
    showId: t.showId,
    extra,
  });
}

/** Where a song or an episode leads. */
export const artistItem = (t: AudioTrack): CatalogItem =>
  CatalogItem.fromPartial({
    id: t.extra.artist_id,
    title: t.subtitle,
    mediaType: 'music',
    isDir: true,
    extra: {kind: 'artist'},
  });
export const albumItem = (t: AudioTrack): CatalogItem =>
  CatalogItem.fromPartial({
    id: t.extra.album_id,
    title: t.extra.album ?? '',
    posterUrl: t.cover,
    mediaType: 'music',
    isDir: true,
    extra: {kind: 'album', plot: t.subtitle},
  });
export const showItem = (t: AudioTrack): CatalogItem =>
  CatalogItem.fromPartial({id: t.showId, title: t.subtitle, posterUrl: t.cover, mediaType: 'podcast', isDir: true});

/** The playable entries of a list, in order: albums and shows are left out. */
export function tracksOf(pluginId: string, items: CatalogItem[], show?: CatalogItem): AudioTrack[] {
  return items.filter(i => !i.isDir && asKind(i.mediaType)).map(i => trackOf(pluginId, i, show));
}

export const isArtist = (i: CatalogItem) => i.isDir && i.extra?.kind === 'artist';

/** What a cover is, in a word; '' where the title says it ("Brani che ti piacciono", a genre). */
export function audioKindLabel(i: CatalogItem): string {
  const kind = asKind(i.mediaType);
  if (kind === 'podcast') {
    return i.isDir ? 'Podcast' : 'Episodio';
  }
  if (!kind) {
    return '';
  }
  switch (i.isDir ? i.extra?.kind : 'song') {
    case 'song':
      return 'Brano';
    case 'album':
      return 'Album';
    case 'artist':
      return 'Artista';
    case 'playlist':
      return 'Playlist';
    default:
      return '';
  }
}

/** Things of several kinds together: only there each says which it is. */
export const mixedKinds = (items: CatalogItem[]) => new Set(items.map(audioKindLabel).filter(Boolean)).size > 1;

// A plugin may say it already, in a word of its own: "Singolo • 2024".
const SAYS_KIND = /^(Album|Singolo|EP|Raccolta|Playlist|Artista|Podcast)(?=\s*[•·]|$)/;

/** The line under a card: who made it, and what it is with `kind`. */
export function itemSubtitle(i: CatalogItem, kind = false): string {
  if (isArtist(i)) {
    return 'Artista';
  }
  const by = i.isDir ? i.extra?.plot ?? '' : trackOf('', i).subtitle;
  if (!kind) {
    return by;
  }
  if (i.isDir && SAYS_KIND.test(by)) {
    return by.replace(/ • /g, ' · ');
  }
  return [audioKindLabel(i), by].filter(Boolean).join(' · ');
}

export function fmtTime(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const m = Math.floor(s / 60) % 60;
  const ss = String(s % 60).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** "1 h 47 min", "28 min". */
export function fmtLength(secs: number): string {
  if (secs <= 0) {
    return '';
  }
  const m = Math.ceil(secs / 60);
  return m < 60 ? `${m} min` : m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];

/** "23 dic" this year, "23 dic 2024" otherwise; '' for no usable date. */
export function fmtDate(iso: string, now = new Date()): string {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(iso);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  if (!m || !month) {
    return '';
  }
  const day = `${Number(m[3])} ${month}`;
  return Number(m[1]) === now.getFullYear() ? day : `${day} ${m[1]}`;
}
