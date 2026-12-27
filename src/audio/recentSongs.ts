// The songs last played here, newest first: the first row of a music plugin's
// home (pileus-player's audio_history.dart). Device-local, per profile and
// plugin.

import AsyncStorage from '@amazon-devices/react-native-async-storage__async-storage';
import {mycelium} from '../core/api';
import {CatalogItem} from '../gen/media';

export interface RecentSong {
  id: string;
  title: string;
  artist: string;
  cover: string;
}

const MAX = 20;
const KEY = 'pileus.recentSongs.v1';
const NONE: RecentSong[] = [];
let store: Record<string, RecentSong[]> = {};
let loaded: Promise<void> | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach(f => f());

const keyFor = (pluginId: string) => `${mycelium.creds?.profileId ?? ''}:${pluginId}`;

function load(): Promise<void> {
  loaded ??= AsyncStorage.getItem(KEY)
    .then(raw => {
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === 'object') {
        store = parsed;
        changed();
      }
    })
    .catch(() => {});
  return loaded;
}

export const recentSongs = {
  /** The same array until something changes (useSyncExternalStore). */
  list: (pluginId: string): RecentSong[] => store[keyFor(pluginId)] ?? NONE,
  /** Once what was saved is read, or it would be written over. */
  add(pluginId: string, song: RecentSong): Promise<void> {
    const k = keyFor(pluginId);
    return load().then(() => {
      store = {...store, [k]: [song, ...(store[k] ?? NONE).filter(s => s.id !== song.id)].slice(0, MAX)};
      changed();
      AsyncStorage.setItem(KEY, JSON.stringify(store)).catch(() => {});
    });
  },
  subscribe(f: () => void): () => void {
    listeners.add(f);
    load();
    return () => {
      listeners.delete(f);
    };
  },
};

export const songItem = (s: RecentSong): CatalogItem =>
  CatalogItem.fromPartial({
    id: s.id,
    title: s.title,
    posterUrl: s.cover,
    mediaType: 'music',
    extra: s.artist ? {artist: s.artist} : {},
  });
