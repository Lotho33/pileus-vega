// What a page already read, kept above the component for the way back to it:
// HomeScreen's details stack is a single slot, so opening a related title
// unmounts the page and Back remounts it. Short-lived on purpose — a TV app
// stays open for days, and an entry without an age would hide the episode that
// came out in the meantime until the app is restarted. Per profile, since a
// plugin may answer two profiles differently.

import {mycelium} from './api';

const TTL_MS = 5 * 60_000;

export class ShortCache<T> {
  private readonly entries = new Map<string, {at: number; value: T}>();

  constructor(private readonly max: number) {}

  get(pluginId: string, id: string): T | undefined {
    const k = this.key(pluginId, id);
    const hit = this.entries.get(k);
    if (!hit) {
      return undefined;
    }
    if (Date.now() - hit.at >= TTL_MS) {
      this.entries.delete(k);
      return undefined;
    }
    return hit.value;
  }

  /** Stores `value`; past `max` the oldest entry goes. */
  set(pluginId: string, id: string, value: T) {
    const k = this.key(pluginId, id);
    this.entries.delete(k);
    this.entries.set(k, {at: Date.now(), value});
    if (this.entries.size > this.max) {
      this.entries.delete(this.entries.keys().next().value as string);
    }
  }

  private key(pluginId: string, id: string): string {
    return [mycelium.creds?.profileId ?? '', pluginId, id].join('\u0000');
  }
}
