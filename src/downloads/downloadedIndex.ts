// What the active profile already downloaded (or is downloading), by plugin +
// media id — so a details page shows "Scaricato" instead of offering the same
// episode/movie again (pileus-player downloaded_index.dart). One
// ListDownloads shared by every chip on screen, refreshed at most every TTL.

import {useEffect, useState} from 'react';
import {mycelium} from '../core/api';
import type {DownloadInfo} from '../gen/media';

const TTL_MS = 20000;
// Statuses that mean "you have it, or it is coming".
const ACTIVE = new Set(['queued', 'scheduled', 'running', 'paused', 'completed']);

const key = (pluginId: string, mediaId: string) => `${pluginId}\u0000${mediaId}`;

let ids = new Set<string>();
let profile: string | null = null;
let at = 0;
let loading: Promise<void> | null = null;
/** Bumped by every list taken in. */
let version = 0;
const listeners = new Set<() => void>();

const notify = () => listeners.forEach(l => l());

export const downloadedIndex = {
  has(pluginId: string, mediaId: string): boolean {
    return !!mediaId && profile === mycelium.creds.profileId && ids.has(key(pluginId, mediaId));
  },

  /** Fetches the list unless a fresh one (same profile) is already here. */
  refresh(force = false): Promise<void> {
    const pid = mycelium.creds.profileId;
    if (!force && profile === pid && Date.now() - at < TTL_MS) {
      return Promise.resolve();
    }
    if (!loading) {
      const asked = version;
      loading = mycelium
        .listDownloads()
        .then(r => {
          // Asked before a newer list was handed over (a download deleted
          // meanwhile): its answer would bring the deleted one back.
          if (asked === version) {
            downloadedIndex.apply(r.downloads, pid);
          }
        })
        .catch(() => {})
        .finally(() => {
          loading = null;
        });
    }
    return loading;
  },

  /** A list just read, by this index or by the downloads page: every details
   * page open under the settings follows at once, not at its next poll. */
  apply(downloads: DownloadInfo[], pid: string | null = mycelium.creds?.profileId ?? null) {
    ids = new Set(downloads.filter(d => ACTIVE.has(d.status)).map(d => key(d.pluginId, d.mediaId)));
    profile = pid;
    at = Date.now();
    version++;
    notify();
  },

  /** A download was just requested: mark it at once, the next list confirms. */
  markRequested(pluginId: string, mediaIds: string[]) {
    if (profile !== mycelium.creds.profileId) {
      ids = new Set();
      profile = mycelium.creds.profileId;
    }
    // A list asked for before this doesn't know about it yet.
    version++;
    ids = new Set([...ids, ...mediaIds.map(m => key(pluginId, m))]);
    notify();
  },

  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },

  /** For tests. */
  reset() {
    ids = new Set();
    profile = null;
    at = 0;
    loading = null;
  },
};

/**
 * Whether this title is already downloaded (or on its way); refreshes the
 * index on mount and every TTL. `covered` (the player is open on top) stops
 * the poll for the whole playback, and the effect re-reads when it clears.
 */
export function useDownloaded(pluginId: string, mediaId: string, covered = false): boolean {
  const [done, setDone] = useState(() => downloadedIndex.has(pluginId, mediaId));
  useEffect(() => {
    const update = () => setDone(downloadedIndex.has(pluginId, mediaId));
    const off = downloadedIndex.subscribe(update);
    update();
    downloadedIndex.refresh();
    // This page stays mounted under Settings and under the player (where a
    // download can be deleted, or lost to the server's quota): re-read the
    // list on the TTL instead of only at mount, or "Scaricato" outlives the
    // download. Covered, that poll is an hour of ListDownloads behind a
    // screen nobody is looking at, so it waits for the player to close.
    if (covered) {
      return () => off();
    }
    const t = setInterval(() => downloadedIndex.refresh(), TTL_MS);
    return () => {
      off();
      clearInterval(t);
    };
  }, [pluginId, mediaId, covered]);
  return done;
}
