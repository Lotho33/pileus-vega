// What this device remembers of listening, per profile AND per plugin (never
// shown to another profile; no profile → nothing kept): the songs and lists
// played last, and where each episode was left (pileus-player's
// audio_history.dart). The server keeps one resume point per show.

import AsyncStorage from '@amazon-devices/react-native-async-storage__async-storage';
import {mycelium} from '../core/api';
import {CatalogItem} from '../gen/media';
import {AudioTrack, trackItem, trackOf} from './track';

const KEY = 'pileus.audioHistory.v1';
const MAX_RECENT = 30;
const MAX_LISTS = 12;
const MAX_POSITIONS = 300;
/** The credits don't count: from here on it has been listened to. */
export const EPISODE_DONE = 0.95;

interface Shelf {
  /** Cards, last played first. */
  recent: unknown[];
  lists: unknown[];
  /** [episode id, position, duration], oldest write first. */
  positions: [string, number, number][];
}

let store: Record<string, Shelf> = {};
let loaded: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();

export function loadAudioHistory(): Promise<void> {
  if (!loaded) {
    loaded = AsyncStorage.getItem(KEY)
      .then(raw => {
        const parsed = raw ? JSON.parse(raw) : {};
        store = parsed && typeof parsed === 'object' ? parsed : {};
        changed();
      })
      .catch(() => {});
  }
  return loaded;
}

function changed() {
  version++;
  listeners.forEach(l => l());
}

const key = (pluginId: string) => {
  const profile = mycelium.creds.profileId;
  return profile && pluginId ? `${profile}:${pluginId}` : null;
};

function shelf(pluginId: string): Shelf | null {
  const k = key(pluginId);
  return k ? store[k] ?? {recent: [], lists: [], positions: []} : null;
}

function write(pluginId: string, change: Partial<Shelf>) {
  const k = key(pluginId);
  const old = shelf(pluginId);
  if (!k || !old) {
    return;
  }
  store[k] = {...old, ...change};
  AsyncStorage.setItem(KEY, JSON.stringify(store)).catch(() => {});
}

const items = (list: unknown[] | undefined) =>
  (list ?? []).map(j => CatalogItem.fromPartial(j as Partial<CatalogItem>)).filter(i => i.id);
const onTop = (i: CatalogItem, list: CatalogItem[], max: number) =>
  [i, ...list.filter(o => o.id !== i.id)].slice(0, max);

export const audioHistory = {
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
  version: () => version,
  recent: (pluginId: string): AudioTrack[] => items(shelf(pluginId)?.recent).map(i => trackOf(pluginId, i)),
  addRecent(t: AudioTrack) {
    write(t.pluginId, {recent: onTop(trackItem(t), items(shelf(t.pluginId)?.recent), MAX_RECENT)});
    changed();
  },
  /** Out of the songs played last; where an episode was left stays. */
  forget(t: AudioTrack) {
    write(t.pluginId, {recent: items(shelf(t.pluginId)?.recent).filter(i => i.id !== t.id)});
    changed();
  },
  recentLists: (pluginId: string): CatalogItem[] => items(shelf(pluginId)?.lists),
  addRecentList(pluginId: string, i: CatalogItem) {
    write(pluginId, {lists: onTop(i, items(shelf(pluginId)?.lists), MAX_LISTS)});
    changed();
  },
  forgetList(pluginId: string, id: string) {
    write(pluginId, {lists: items(shelf(pluginId)?.lists).filter(i => i.id !== id)});
    changed();
  },
  /** Where an episode was left on this device, in seconds; null = never opened. */
  position(pluginId: string, id: string): {at: number; total: number; done: boolean} | null {
    const p = shelf(pluginId)?.positions.find(e => e[0] === id);
    return p ? {at: p[1], total: p[2], done: p[2] > 0 && p[1] / p[2] >= EPISODE_DONE} : null;
  },
  savePosition(t: AudioTrack, at: number, total: number) {
    const old = shelf(t.pluginId)?.positions ?? [];
    const next: Shelf['positions'] = [...old.filter(e => e[0] !== t.id), [t.id, Math.floor(at), Math.floor(total)]];
    write(t.pluginId, {positions: next.slice(-MAX_POSITIONS)});
  },
  /** Listened to, or not at all. */
  mark(t: AudioTrack, listened: boolean) {
    if (listened) {
      const total = t.duration || 60;
      this.savePosition(t, total, total);
    } else {
      write(t.pluginId, {positions: (shelf(t.pluginId)?.positions ?? []).filter(e => e[0] !== t.id)});
    }
    changed();
  },
  _reset() {
    store = {};
    loaded = null;
  },
};
