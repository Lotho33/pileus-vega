// What the audio home shows (pileus-player's audio_home.dart): what was
// listened to on this device, the profile's playlists and favourites, mixes
// made from them, the new episodes of the podcasts followed, then the
// plugin's own catalogs.

import {newPodcastEpisodes} from './newPodcastEpisodes';
import {useEffect, useMemo, useState, useSyncExternalStore} from 'react';
import {mycelium} from '../core/api';
import {myListCatalogItem, useMyList} from '../core/myList';
import {CatalogItem, ContinueWatchingItem, MyListItem, Playlist, PluginInfo} from '../gen/media';
import {audioHistory, loadAudioHistory} from './history';
import {albumItem, AudioTrack, isArtist, pluginAudioKind, trackFromCw, trackItem, trackOf, tracksOf} from './track';
import {LIKED_ID, PLAYLIST_PREFIX, Shelf} from './ui';

const FRESH_MS = 10 * 60_000;
const NEW_EPISODE_MS = 14 * 86400_000;
const MAX_SHOWS = 10;

type Loaded = CatalogItem[] | 'failed';
// Kept while the app runs: coming back to a plugin shows its rows at once.
const cache = new Map<string, {at: number; items: CatalogItem[]}>();
const cacheKey = (pluginId: string, id: string) => `${mycelium.creds.profileId}\u0000${pluginId}\u0000${id}`;

export const likedItem = (): CatalogItem =>
  CatalogItem.fromPartial({id: LIKED_ID, title: 'Brani che ti piacciono', mediaType: 'music', isDir: true});

const playlistItem = (p: Playlist): CatalogItem =>
  CatalogItem.fromPartial({
    id: PLAYLIST_PREFIX + p.id,
    title: p.name,
    posterUrl: p.coverUrl,
    mediaType: 'music',
    isDir: true,
    extra: {kind: 'playlist', plot: p.count === 1 ? '1 brano' : `${p.count} brani`},
  });

const savedOf = (pluginId: string, saved: MyListItem[]) =>
  saved
    .filter(i => i.pluginId === pluginId && !i.mediaId.startsWith('pileus-playlist:'))
    .map(i => myListCatalogItem(i));

export function likedSongs(pluginId: string, saved: MyListItem[]): CatalogItem[] {
  return savedOf(pluginId, saved).filter(i => i.mediaType === 'music' && !i.isDir);
}

/**
 * The album of `t`. A search result doesn't say it, its radio (which starts
 * from the song itself) does. null: it has none, or it can't be known now.
 */
export async function albumOf(t: AudioTrack): Promise<CatalogItem | null> {
  if (t.extra.album_id) {
    return albumItem(t);
  }
  if (t.podcast || !t.radioId) {
    return null;
  }
  try {
    const r = await mycelium.browse(t.pluginId, t.radioId);
    const same = tracksOf(t.pluginId, r.items).find(x => x.id === t.id && x.extra.album_id);
    return same ? albumItem(same) : null;
  } catch {
    return null;
  }
}

/** The radio of songs played last or liked, one per artist. */
export function mixesFrom(songs: AudioTrack[]): CatalogItem[] {
  const artists = new Set<string>();
  const out: CatalogItem[] = [];
  for (const t of songs) {
    const artist = t.subtitle.split(/, | e | & /)[0];
    if (!t.radioId || !artist || artists.has(artist) || out.length >= 10) {
      continue;
    }
    artists.add(artist);
    out.push(
      CatalogItem.fromPartial({
        id: t.radioId,
        title: `Mix di ${artist}`,
        posterUrl: t.cover,
        mediaType: 'music',
        isDir: true,
        extra: {kind: 'playlist', plot: `Da «${t.title}» e simili`},
      }),
    );
  }
  return out;
}

/** The latest episode of each of `shows` out in the last two weeks, newest first. */
async function newEpisodesOf(pluginId: string, shows: CatalogItem[]): Promise<AudioTrack[]> {
  const since = Date.now() - NEW_EPISODE_MS;
  const latest = await newPodcastEpisodes.latest(
    pluginId,
    shows.map(s => s.id),
  );
  const found = shows.map(s => {
    const i = latest.get(s.id);
    return i && tracksOf(pluginId, [i], s).find(t => Date.parse(t.airDate.slice(0, 10)) > since);
  });
  return found.filter((t): t is AudioTrack => !!t).sort((a, b) => b.airDate.localeCompare(a.airDate));
}

export function useAudioShelves(
  plugin: PluginInfo,
  cw: ContinueWatchingItem[],
  open: (item: CatalogItem, among: CatalogItem[]) => void,
  resume: (t: AudioTrack, from: number) => void,
): {shelves: Shelf[]; failed: boolean; retry: () => void} {
  const id = plugin.pluginId;
  const podcast = pluginAudioKind(plugin) === 'podcast';
  const {items: saved, supported} = useMyList();
  const heard = useSyncExternalStore(audioHistory.subscribe, audioHistory.version);
  const [catalogs, setCatalogs] = useState<Record<string, Loaded>>({});
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [fresh, setFresh] = useState<AudioTrack[]>([]);
  const [attempt, setAttempt] = useState(0);
  const catalogIds = plugin.catalogs.map(c => c.id).join('\u0000');

  useEffect(() => {
    let alive = true;
    loadAudioHistory();
    for (const c of catalogIds ? catalogIds.split('\u0000') : []) {
      const key = cacheKey(id, c);
      const hit = cache.get(key);
      const put = (v: Loaded) => alive && setCatalogs(m => ({...m, [c]: v}));
      if (hit) {
        put(hit.items);
        if (Date.now() - hit.at < FRESH_MS) {
          continue;
        }
      }
      mycelium
        .getCatalog(id, c)
        .then(r => {
          cache.set(key, {at: Date.now(), items: r.items});
          put(r.items);
        })
        .catch(() => !hit && put('failed'));
    }
    return () => {
      alive = false;
    };
  }, [id, catalogIds, attempt]);

  useEffect(() => {
    let alive = true;
    if (!podcast) {
      // A server without them: no row.
      mycelium.getPlaylists().then(
        l => alive && setPlaylists(l.filter(p => p.pluginId === id)),
        () => {},
      );
    }
    return () => {
      alive = false;
    };
  }, [id, podcast, attempt]);

  const shows = useMemo(
    () => (podcast ? savedOf(id, saved).filter(i => i.isDir) : []).slice(0, MAX_SHOWS),
    [id, podcast, saved],
  );
  const showIds = shows.map(s => s.id).join('\u0000');
  useEffect(() => {
    let alive = true;
    newEpisodesOf(id, shows).then(l => alive && setFresh(l));
    return () => {
      alive = false;
    };
    // The same shows in another order ask nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, showIds]);

  const shelves = useMemo(() => {
    const out: Shelf[] = [];
    const add = (sid: string, title: string, items: CatalogItem[], more: Partial<Shelf> = {}) => {
      if (items.length || more.loading) {
        out.push({id: sid, title, items, onOpen: open, ...more});
      }
    };
    if (podcast) {
      const left = cw.filter(i => i.pluginId === id);
      add(
        '#continue',
        'Continua ad ascoltare',
        left.map(i => trackItem(trackFromCw(i))),
        {
          progress: Object.fromEntries(left.map(i => [i.mediaId, i.totalTime > 0 ? i.progressTime / i.totalTime : 0])),
          onOpen: item => {
            const row = left.find(i => i.mediaId === item.id);
            if (row) {
              resume(trackFromCw(row), row.progressTime);
            }
          },
        },
      );
      const unheard = fresh.filter(t => !audioHistory.position(id, t.id)?.done);
      add('#new', 'Nuovi episodi', unheard.map(trackItem));
      add('#shows', 'I tuoi podcast', shows);
    } else {
      const mine = savedOf(id, saved);
      const recent = audioHistory.recent(id);
      add(
        '#recent',
        'Ascoltati di recente',
        [
          ...(supported ? [likedItem()] : []),
          ...audioHistory
            .recentLists(id)
            .filter(i => i.id !== LIKED_ID)
            .slice(0, 5),
          ...recent.slice(0, 12).map(trackItem),
        ],
        {
          kinds: true,
          forget: i => (i.isDir ? audioHistory.forgetList(id, i.id) : audioHistory.forget(trackOf(id, i))),
        },
      );
      add('#own', 'Le tue playlist', playlists.map(playlistItem));
      add('#mixes', 'Fatti per te', mixesFrom([...recent, ...likedSongs(id, saved).map(i => trackOf(id, i))]));
      add('#artists', 'I tuoi artisti', mine.filter(isArtist));
      add(
        '#albums',
        'Album e playlist salvati',
        mine.filter(i => i.isDir && !isArtist(i)),
      );
    }
    for (const c of plugin.catalogs) {
      const items = catalogs[c.id];
      if (items !== 'failed') {
        add(c.id, c.name, items ?? [], {loading: !items});
      }
    }
    return out;
    // `heard`: the history changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [podcast, cw, id, fresh, shows, saved, supported, playlists, plugin.catalogs, catalogs, heard, open, resume]);

  return {
    shelves,
    failed: Object.values(catalogs).includes('failed'),
    retry: () => setAttempt(n => n + 1),
  };
}
