// The play queue (pileus-player's audio_queue.dart): what plays now and what
// comes after, in play order. Shuffle reorders what is still to come; off, the
// original order is back. Entries are compared by identity: the same song can
// be queued twice.

import type {AudioTrack} from './track';

export interface QueueEntry {
  track: AudioTrack;
  /** Asked for by hand and not played yet: before the rest of the album, and outliving it. */
  queued?: boolean;
}
export type Repeat = 'off' | 'all' | 'one';

export class AudioQueue {
  entries: QueueEntry[] = [];
  index = -1;
  repeat: Repeat = 'off';
  private original: QueueEntry[] | null = null;

  constructor(private readonly random: () => number = Math.random) {}

  get shuffled(): boolean {
    return this.original !== null;
  }
  get current(): QueueEntry | null {
    return this.entries[this.index] ?? null;
  }
  get upcoming(): QueueEntry[] {
    return this.index < 0 ? [] : this.entries.slice(this.index + 1);
  }
  /** What follows by itself; null = the queue ends. */
  get next(): QueueEntry | null {
    return this.entries[this.index + 1] ?? (this.repeat === 'all' && this.entries.length > 1 ? this.entries[0] : null);
  }
  get previous(): QueueEntry | null {
    if (this.index > 0) {
      return this.entries[this.index - 1];
    }
    return this.repeat === 'all' && this.entries.length > 1 ? this.entries[this.entries.length - 1] : null;
  }

  /** The songs asked for by hand, still to come. */
  get queued(): QueueEntry[] {
    return this.upcoming.filter(e => e.queued);
  }

  /** Another list to play. What was queued by hand still comes first. */
  set(tracks: AudioTrack[], index = 0, shuffle = false) {
    const waiting = tracks.length ? this.queued : [];
    this.entries = tracks.map(track => ({track}));
    this.original = null;
    this.index = tracks.length ? Math.max(0, Math.min(index, tracks.length - 1)) : -1;
    this.entries.splice(this.index + 1, 0, ...waiting);
    if (shuffle) {
      this.setShuffle(true);
    }
  }

  clear() {
    this.set([]);
  }

  moveTo(e: QueueEntry): boolean {
    if (!this.entries.includes(e)) {
      return false;
    }
    // Going elsewhere in the list, what was queued by hand comes along.
    const waiting = e.queued ? [] : this.queued;
    this.entries = this.entries.filter(x => !waiting.includes(x));
    this.index = this.entries.indexOf(e);
    this.entries.splice(this.index + 1, 0, ...waiting);
    e.queued = false;
    return true;
  }

  setShuffle(on: boolean) {
    const playing = this.current;
    if (on === this.shuffled || !playing) {
      return;
    }
    const waiting = this.queued;
    if (on) {
      this.original = [...this.entries];
      const rest = this.entries.filter(e => e !== playing && !waiting.includes(e));
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]];
      }
      this.entries = [playing, ...waiting, ...rest];
    } else {
      this.entries = (this.original ?? this.entries).filter(e => !waiting.includes(e));
      this.original = null;
      this.entries.splice(this.entries.indexOf(playing) + 1, 0, ...waiting);
    }
    this.index = this.entries.indexOf(playing);
  }

  private queuedEntryOf(t: AudioTrack): QueueEntry | undefined {
    return this.queued.find(e => e.track.id === t.id && e.track.pluginId === t.pluginId);
  }

  private insert(track: AudioTrack, at: number): QueueEntry {
    const e: QueueEntry = {track, queued: true};
    if (this.original && this.current) {
      this.original.splice(this.original.indexOf(this.current) + 1, 0, e);
    }
    this.entries = [...this.entries.slice(0, at), e, ...this.entries.slice(at)];
    return e;
  }

  /** Right after the song playing. Queued already, it moves up. */
  playNext(t: AudioTrack): QueueEntry {
    const old = this.queuedEntryOf(t);
    if (old) {
      this.remove(old);
    }
    return this.insert(t, this.index + 1);
  }

  /** After those queued before this one; null when it is waiting there already. */
  enqueue(t: AudioTrack): QueueEntry | null {
    return this.queuedEntryOf(t) ? null : this.insert(t, this.index + 1 + this.queued.length);
  }

  /** Not the entry playing now: skip it instead. */
  remove(e: QueueEntry) {
    const i = this.entries.indexOf(e);
    if (i < 0 || i === this.index) {
      return;
    }
    this.entries = this.entries.filter(x => x !== e);
    this.original = this.original?.filter(x => x !== e) ?? null;
    if (i < this.index) {
      this.index--;
    }
  }

  /** Only the entry playing now stays (and what was queued by hand), then `tracks`. */
  goOnWith(tracks: AudioTrack[]) {
    if (this.current) {
      this.entries = [this.current, ...this.queued, ...tracks.map(track => ({track}))];
      this.original = null;
      this.index = 0;
    }
  }

  addAll(tracks: AudioTrack[]) {
    const added = tracks.map(track => ({track}));
    this.original?.push(...added);
    this.entries = [...this.entries, ...added];
  }
}
