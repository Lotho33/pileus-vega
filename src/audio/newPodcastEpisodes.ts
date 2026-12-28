// The podcast home's "Nuovi episodi" row (library.ts): the newest episode of
// each show this profile saved.
//
// Every show is asked once, with the first page of its Browse (a podcast's
// list comes newest first): at most three at a time, and only while the home
// is on screen. The answer is kept for half an hour, so coming back to the
// home does not ask again. A show that fails is left out of the row; it does
// not empty it.

import {BrowseResponse, CatalogItem} from '../gen/media';
import {mycelium} from '../core/api';

const TTL_MS = 30 * 60 * 1000;
/** Browse calls in flight at once. */
const PARALLEL = 3;
/** How many shows the row takes episodes from. */
const MAX_SHOWS = 24;

interface Entry {
  at: number;
  items: CatalogItem[];
}

/** When the plugin says the episode came out (`extra.air_date`, as AudioFolder). */
export const episodeWhen = (i: CatalogItem): number => {
  const t = Date.parse(i.extra?.air_date ?? '');
  return Number.isFinite(t) ? t : 0;
};

export class PodcastNewStore {
  private cache = new Map<string, Entry>();
  private inFlight = new Map<string, Promise<CatalogItem[]>>();

  constructor(
    private readonly browse: (pluginId: string, showId: string) => Promise<BrowseResponse>,
    private readonly profile: () => string = () => mycelium.creds?.profileId ?? '',
    private readonly now: () => number = Date.now,
  ) {}

  /** The newest episode of each of `showIds`, in their order; a show that fails is left out. */
  async latest(pluginId: string, showIds: string[]): Promise<Map<string, CatalogItem>> {
    const shows = [...new Set(showIds.filter(Boolean))].slice(0, MAX_SHOWS);
    let next = 0;
    await Promise.all(
      Array.from({length: Math.min(PARALLEL, shows.length)}, async () => {
        while (next < shows.length) {
          await this.episodes(pluginId, shows[next++]).catch(() => undefined);
        }
      }),
    );
    const out = new Map<string, CatalogItem>();
    for (const s of shows) {
      const newest = [...(this.fresh(pluginId, s) ?? [])].sort((x, y) => episodeWhen(y) - episodeWhen(x))[0];
      if (newest) {
        out.set(s, newest);
      }
    }
    return out;
  }

  private key(pluginId: string, showId: string): string {
    return `${this.profile()}\u0000${pluginId}\u0000${showId}`;
  }

  private fresh(pluginId: string, showId: string): CatalogItem[] | undefined {
    const e = this.cache.get(this.key(pluginId, showId));
    return e && this.now() - e.at < TTL_MS ? e.items : undefined;
  }

  /** One Browse per show: the cache while it is fresh, the call in flight meanwhile. */
  private episodes(pluginId: string, showId: string): Promise<CatalogItem[]> {
    const cached = this.fresh(pluginId, showId);
    if (cached) {
      return Promise.resolve(cached);
    }
    const k = this.key(pluginId, showId);
    const call = this.inFlight.get(k);
    if (call) {
      return call;
    }
    const p = this.browse(pluginId, showId)
      .then(r => r.items.filter(i => !i.isDir))
      .then(items => {
        // A failure is not remembered: the next visit asks the server again.
        this.cache.set(k, {at: this.now(), items});
        if (this.cache.size > MAX_SHOWS) {
          this.cache.delete(this.cache.keys().next().value as string);
        }
        return items;
      });
    this.inFlight.set(k, p);
    const done = () => {
      if (this.inFlight.get(k) === p) {
        this.inFlight.delete(k);
      }
    };
    p.then(done, done);
    return p;
  }
}

export const newPodcastEpisodes = new PodcastNewStore((pluginId, showId) => mycelium.browse(pluginId, showId));
