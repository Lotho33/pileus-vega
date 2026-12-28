// Music and podcast playback, app-wide: it goes on while browsing
// (pileus-player's features/audio/audio_controller.dart). The pages only draw
// this. A stream address is asked to the server when its turn comes, the next
// one a little early, so songs follow each other quickly.

import {useSyncExternalStore} from 'react';
import {AppState} from 'react-native';
import type {IComponentInstance} from '@amazon-devices/react-native-kepler';
import {mycelium} from '../core/api';
import {deleteProgress, updateProgress} from '../core/cwOffline';
import {GrpcError, GrpcStatus} from '../core/grpcWeb';
import {attachRemoteAudio, remoteChanged} from '../core/remote';
import {RemoteAction, RemoteCommand, RemotePlayerState, RemotePlayerState_Phase} from '../gen/media';
import type {MediaKeyActions} from '../player/mediaKeys';
import {AudioEngine} from './engine';
import {audioHistory, EPISODE_DONE} from './history';
import {AudioQueue, QueueEntry, Repeat} from './queue';
import {AudioTrack, tracksOf} from './track';

const PRELOAD_AFTER_S = 8;
const SAVE_EVERY_MS = 15000;
const RESOLVE_TIMEOUT_MS = 30000;
const START_TIMEOUT_MS = 20000;
export const SPEEDS = [1, 1.25, 1.5, 1.75, 2, 0.75];

interface Address {
  url: string;
}

export class AudioController {
  readonly queue = new AudioQueue();
  /** Where the queue comes from ("Album…"), '' = nowhere in particular. */
  context = '';
  loading = false;
  error = '';
  /** `error` is another device playing: "Riproduci qui" takes over. */
  elsewhere = false;
  speed = 1;
  /** Vega's component, for the media keys (HomeScreen). */
  instance: () => IComponentInstance | null = () => null;
  /** A "continue listening" row changed on the server (HomeScreen). */
  onProgress: () => void = () => {};

  private engine: AudioEngine | null = null;
  private loaded: QueueEntry | null = null;
  private startAt = 0;
  private wantPlay = false;
  private gen = 0;
  private skipped = 0;
  private reopened = false;
  private profile = '';
  private extended = new Set<string>();
  private ahead: {entry: QueueEntry; address: Promise<Address[]>} | null = null;
  private saveTimer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<() => void>();
  private secondListeners = new Set<() => void>();
  private version = 0;
  private lastSecond = -1;

  constructor() {
    // A TV app plays nothing once it's left.
    AppState.addEventListener('change', s => {
      if (s === 'background' && this.playing) {
        this.pause();
      }
    });
  }

  // ── for the pages ───────────────────────────────────────────────────────

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };
  subscribeSecond = (l: () => void) => {
    this.secondListeners.add(l);
    return () => {
      this.secondListeners.delete(l);
    };
  };
  snapshot = () => this.version;
  second = () => Math.floor(this.position);

  get track(): AudioTrack | null {
    return this.queue.current?.track ?? null;
  }
  get active(): boolean {
    return this.track !== null;
  }
  get playing(): boolean {
    return this.active && !this.error && (this.loading || !this.loaded ? this.wantPlay : !!this.engine?.playing);
  }
  get position(): number {
    return this.loaded && !this.loading && this.engine ? this.engine.position : this.startAt;
  }
  get duration(): number {
    return (this.loaded && this.engine?.duration) || this.track?.duration || 0;
  }

  private changed() {
    this.version++;
    this.listeners.forEach(l => l());
    this.ticked();
    attachRemoteAudio(this.active ? this.remote : null);
    remoteChanged();
  }

  private ticked() {
    const s = this.second();
    if (s !== this.lastSecond) {
      this.lastSecond = s;
      this.secondListeners.forEach(l => l());
    }
  }

  // ── what the pages call ─────────────────────────────────────────────────

  /** A single song goes on with its radio (track.radioId). */
  play(tracks: AudioTrack[], o: {index?: number; shuffle?: boolean; from?: number; context?: string} = {}) {
    if (!tracks.length) {
      return;
    }
    this.save();
    this.context = o.context ?? '';
    this.extended.clear();
    this.queue.set(tracks, o.index ?? 0, o.shuffle);
    this.load({from: o.from});
    this.extend();
  }

  /** After the song playing, before the rest of its album. What was added; null: nothing was playing, so it plays now. */
  addToQueue(tracks: AudioTrack[]): QueueEntry[] | null {
    if (!this.active) {
      this.play(tracks);
      return null;
    }
    const added = tracks.map(t => this.queue.enqueue(t)).filter((e): e is QueueEntry => !!e);
    this.changed();
    return added;
  }

  playNext(t: AudioTrack) {
    if (!this.active) {
      this.play([t]);
      return;
    }
    this.queue.playNext(t);
    this.changed();
  }

  removeFromQueue(e: QueueEntry) {
    this.queue.remove(e);
    this.changed();
  }

  /** The song goes on; after it, the ones like it. */
  async radioFromCurrent(context: string): Promise<boolean> {
    const entry = this.queue.current;
    if (!entry) {
      return false;
    }
    try {
      const r = await mycelium.browse(entry.track.pluginId, entry.track.radioId);
      const songs = tracksOf(entry.track.pluginId, r.items).filter(t => t.id !== entry.track.id);
      if (!songs.length || this.queue.current !== entry) {
        return false;
      }
      this.queue.repeat = 'off';
      this.context = context;
      this.extended.clear();
      this.queue.goOnWith(songs);
      this.changed();
      return true;
    } catch {
      return false;
    }
  }

  markListened(t: AudioTrack, listened: boolean) {
    audioHistory.mark(t, listened);
    deleteProgress(t.pluginId, t.id)
      .then(() => this.onProgress())
      .catch(() => {});
  }

  toggle = () => (this.playing ? this.pause() : this.resume());

  resume = () => {
    if (!this.active) {
      return;
    }
    if (this.loading) {
      this.wantPlay = true;
      this.changed();
    } else if (this.error || !this.loaded) {
      this.load({from: this.position});
    } else {
      this.wantPlay = true;
      this.engine?.play();
      this.changed();
    }
  };

  pause = () => {
    this.wantPlay = false;
    this.engine?.pause();
    this.save();
    this.changed();
  };

  next = () => {
    const n = this.queue.next;
    if (n) {
      this.jumpTo(n);
    }
  };

  /** Back to the start first, the track before only within its first seconds. */
  previous = () => {
    const p = this.queue.previous;
    if (!p || this.position > 4) {
      this.seek(0);
    } else {
      this.jumpTo(p);
    }
  };

  jumpTo(e: QueueEntry) {
    this.save();
    if (this.queue.moveTo(e)) {
      this.load();
      this.extend();
    }
  }

  seek = (to: number) => {
    const d = this.duration;
    const t = Math.max(0, d > 0 ? Math.min(to, d - 1) : to);
    if (this.loading || !this.loaded) {
      this.startAt = t;
    } else {
      this.engine?.seek(t);
    }
    this.changed();
  };
  seekBy = (by: number) => this.seek(this.position + by);

  setSpeed(v: number) {
    this.speed = v;
    this.engine?.setRate(this.track?.podcast ? v : 1);
    this.changed();
  }

  toggleShuffle() {
    this.queue.setShuffle(!this.queue.shuffled);
    this.changed();
  }

  cycleRepeat() {
    const order: Repeat[] = ['off', 'all', 'one'];
    this.queue.repeat = order[(order.indexOf(this.queue.repeat) + 1) % order.length];
    this.changed();
  }

  retry = () => this.load({from: this.position, takeOver: this.elsewhere});

  stop = () => {
    if (!this.active) {
      return;
    }
    this.save();
    this.release();
    this.queue.clear();
    this.loading = this.elsewhere = this.wantPlay = false;
    this.error = '';
    this.startAt = 0;
    this.changed();
    mycelium.releasePlayback().catch(() => {});
  };

  /**
   * A film is starting: one sound at a time, and its player gets the TV's
   * decoder to itself. The queue stays; "play" opens the song again where it
   * was.
   */
  releaseForVideo() {
    if (!this.active) {
      return;
    }
    this.save();
    this.startAt = this.position;
    this.wantPlay = this.loading = false;
    this.release();
    this.changed();
  }

  // ── loading ─────────────────────────────────────────────────────────────

  private release() {
    this.gen++;
    this.engine?.destroy();
    this.engine = null;
    this.loaded = null;
    this.ahead = null;
    if (this.saveTimer) {
      clearInterval(this.saveTimer);
      this.saveTimer = null;
    }
  }

  private async load(o: {from?: number; takeOver?: boolean; auto?: boolean} = {}): Promise<void> {
    const entry = this.queue.current;
    if (!entry) {
      return;
    }
    const t = entry.track;
    const ahead = this.ahead?.entry === entry && !o.takeOver ? this.ahead.address : null;
    this.release();
    const gen = this.gen;
    this.profile = mycelium.creds.profileId;
    this.loading = this.wantPlay = true;
    this.elsewhere = false;
    this.error = '';
    this.startAt = o.from ?? 0;
    if (!o.auto) {
      this.skipped = 0;
      this.reopened = false;
    }
    this.changed();
    try {
      if (o.from === undefined && t.podcast) {
        const at = await this.resumePoint(t);
        if (gen !== this.gen) {
          return;
        }
        // A seek made on the page meanwhile wins.
        this.startAt = this.startAt || at;
      }
      const sources = await (ahead ?? this.resolve(t, !!o.takeOver));
      if (gen === this.gen) {
        await this.open(entry, sources, gen);
      }
    } catch (e) {
      if (gen === this.gen) {
        this.fail(e, !!o.auto);
      }
    }
  }

  /** The first of `sources` the device takes. */
  private async open(entry: QueueEntry, sources: Address[], gen: number): Promise<void> {
    const [source, ...others] = sources;
    let settled = false;
    const onError = (message: string) => {
      clearTimeout(silent);
      if (this.engine !== engine) {
        return;
      }
      console.warn(`[audio] ${message}`);
      if (!settled && others.length) {
        engine.destroy();
        this.open(entry, others, gen).catch(e => this.fail(e, false));
      } else if (settled && !this.reopened) {
        // The address expired, or the network went: once, from here.
        this.reopened = true;
        this.load({from: this.position, auto: true});
      } else {
        this.fail('Riproduzione non riuscita', true);
      }
    };
    // Neither playing nor refused: some formats just hang.
    const silent = setTimeout(() => !settled && onError('nessuna risposta dal lettore'), START_TIMEOUT_MS);
    const engine: AudioEngine = new AudioEngine({
      onChange: () => {
        if (this.engine !== engine) {
          return;
        }
        if (!settled && (engine.duration > 0 || engine.position > 0)) {
          settled = true;
          clearTimeout(silent);
          this.started(entry);
        }
        this.onEngine();
      },
      onEnded: () => this.engine === engine && this.ended(),
      onError,
    });
    this.engine = engine;
    await engine.open(source.url, {
      startAt: this.startAt,
      rate: entry.track.podcast ? this.speed : 1,
      play: this.wantPlay,
      instance: this.instance(),
      keys: this.keys,
    });
  }

  private wasPlaying = false;
  private onEngine() {
    if (this.playing !== this.wasPlaying) {
      this.wasPlaying = this.playing;
      this.changed();
    } else {
      this.ticked();
    }
    if (this.playing && this.position > PRELOAD_AFTER_S) {
      this.preload();
    }
  }

  private started(entry: QueueEntry) {
    const t = entry.track;
    this.loaded = entry;
    this.loading = false;
    if (t.podcast) {
      this.saveTimer = setInterval(() => this.playing && this.save(), SAVE_EVERY_MS);
    } else {
      audioHistory.addRecent(t);
    }
    if (!this.wantPlay) {
      this.engine?.pause();
    }
    this.changed();
  }

  /**
   * The track's addresses, the most widely supported format first: AAC plays
   * on every TV, Opus in a WebM doesn't. The others are for when it's refused.
   */
  private async resolve(t: AudioTrack, takeOver: boolean): Promise<Address[]> {
    const sources = await mycelium.getStreams(t.pluginId, t.id);
    const aac = (s: {id: string; label: string}) => (/aac|m4a|mp3/i.test(`${s.id} ${s.label}`) ? 0 : 1);
    const order = [...sources].sort((a, b) => aac(a) - aac(b)).slice(0, 2);
    let last: unknown = 'Nessuna sorgente';
    const out: Address[] = [];
    for (const s of order) {
      try {
        const r = await mycelium.resolveStream(
          {pluginId: t.pluginId, streamId: s.id, takeOver},
          {timeoutMs: RESOLVE_TIMEOUT_MS},
        );
        if (r.resolvedUrl) {
          out.push({url: r.resolvedUrl});
          // One is enough where the format is known to play.
          if (order.length === 1 || aac(s) === 0) {
            break;
          }
        }
      } catch (e) {
        last = e;
        if (e instanceof GrpcError && e.code === GrpcStatus.ABORTED) {
          throw e;
        }
      }
    }
    if (!out.length) {
      throw last;
    }
    return out;
  }

  private preload() {
    const n = this.queue.next;
    if (!n || n.track.podcast || this.ahead?.entry === n || this.queue.repeat === 'one') {
      return;
    }
    const address = this.resolve(n.track, false);
    // A failure shows when its turn comes.
    address.catch(() => {});
    this.ahead = {entry: n, address};
  }

  private fail(e: unknown, auto: boolean) {
    console.warn(`[audio] load failed: ${String(e)}`);
    const taken = e instanceof GrpcError && e.code === GrpcStatus.ABORTED;
    // One unavailable song doesn't stop the list; three in a row is not about
    // the song.
    const n = this.queue.next;
    if (auto && !taken && n && this.skipped < 3) {
      this.skipped++;
      this.queue.moveTo(n);
      this.load({auto: true});
      return;
    }
    const at = this.position;
    this.release();
    this.startAt = at;
    this.loading = this.wantPlay = false;
    this.elsewhere = taken;
    this.error = e instanceof Error ? e.message : String(e);
    this.changed();
  }

  private ended() {
    this.save(true);
    if (this.queue.repeat === 'one' && !this.track?.podcast) {
      this.engine?.seek(0);
      this.engine?.play();
      return;
    }
    const n = this.queue.next;
    if (!n) {
      // Stays on the last one, ready to start again.
      this.release();
      this.startAt = 0;
      this.wantPlay = false;
      this.changed();
      return;
    }
    this.queue.moveTo(n);
    this.load({auto: true});
    this.extend();
  }

  /** With the last song of the queue playing, adds what its radio gives. */
  private async extend() {
    const entry = this.queue.current;
    const t = entry?.track;
    if (!t || t.podcast || !t.radioId || this.queue.upcoming.length || this.queue.repeat !== 'off') {
      return;
    }
    if (this.extended.has(t.id)) {
      return;
    }
    this.extended.add(t.id);
    try {
      const r = await mycelium.browse(t.pluginId, t.radioId);
      // Another song or list was started meanwhile.
      if (this.queue.current !== entry || this.queue.upcoming.length) {
        return;
      }
      const had = new Set(this.queue.entries.map(e => e.track.id));
      this.queue.addAll(tracksOf(t.pluginId, r.items).filter(x => !had.has(x.id)));
      this.changed();
    } catch {
      this.extended.delete(t.id);
    }
  }

  // ── podcast progress ────────────────────────────────────────────────────

  /** Where the episode was left: on any device (what the server keeps), else on this one. */
  private async resumePoint(t: AudioTrack): Promise<number> {
    const here = audioHistory.position(t.pluginId, t.id);
    const rows = await Promise.race([
      mycelium.getContinueWatching(0).catch(() => []),
      new Promise<[]>(r => setTimeout(() => r([]), 3000)),
    ]);
    const row = rows.find(r => r.pluginId === t.pluginId && r.mediaId === t.id && r.progressTime > 0);
    if (row) {
      return row.totalTime > 0 && row.progressTime / row.totalTime >= EPISODE_DONE ? 0 : row.progressTime;
    }
    return here && !here.done ? here.at : 0;
  }

  private save(ended = false) {
    const t = this.loaded?.track;
    // Another profile by now: not its episode.
    if (!t?.podcast || this.loading || this.profile !== mycelium.creds.profileId) {
      return;
    }
    const total = this.duration;
    const at = ended ? total : this.position;
    if (at < 5 || total <= 0) {
      return;
    }
    audioHistory.savePosition(t, at, total);
    if (at / total >= EPISODE_DONE) {
      deleteProgress(t.pluginId, t.id)
        .then(() => this.onProgress())
        .catch(() => {});
      return;
    }
    updateProgress({
      pluginId: t.pluginId,
      mediaId: t.id,
      parentId: t.showId,
      currentPosition: Math.floor(at),
      totalDuration: Math.floor(total),
      navigationContext: t.subtitle,
      title: t.title,
      poster: t.cover,
      plot: t.notes,
    })
      .then(r => {
        if (r?.playbackElsewhere && this.playing && this.loaded?.track === t) {
          this.wantPlay = false;
          this.engine?.pause();
          this.elsewhere = true;
          this.error = `In riproduzione su «${r.playingOn || 'un altro dispositivo'}»`;
          this.changed();
        } else if (!this.playing) {
          this.onProgress();
        }
      })
      .catch(() => {});
  }

  // ── the remote's keys and a phone ───────────────────────────────────────

  readonly keys: MediaKeyActions = {
    play: () => this.resume(),
    pause: () => this.pause(),
    toggle: () => this.toggle(),
    seekBy: (dir, secs) => this.seekBy(dir * (secs || (dir > 0 ? 30 : 15))),
    seekTo: s => this.seek(s),
    next: () => this.next(),
    previous: () => this.previous(),
  };

  private readonly remote = {
    state: (): Partial<RemotePlayerState> => {
      const t = this.track;
      return !t
        ? {}
        : {
            phase: this.error
              ? RemotePlayerState_Phase.ERROR
              : this.loading
              ? RemotePlayerState_Phase.LOADING
              : this.playing
              ? RemotePlayerState_Phase.PLAYING
              : RemotePlayerState_Phase.PAUSED,
            pluginId: t.pluginId,
            mediaId: t.id,
            parentId: t.showId,
            title: t.title,
            showTitle: t.subtitle,
            poster: t.cover,
            position: this.position,
            duration: this.duration,
            hasNext: !!this.queue.next,
            hasPrev: !!this.queue.previous,
            error: this.error,
          };
    },
    handle: (c: RemoteCommand) => {
      if (c.seekTo !== undefined) {
        this.seek(c.seekTo);
      } else if (c.seekBy !== undefined) {
        this.seekBy(c.seekBy);
      } else {
        const act: {[k: number]: () => void} = {
          [RemoteAction.REMOTE_PLAY]: this.resume,
          [RemoteAction.REMOTE_PAUSE]: this.pause,
          [RemoteAction.REMOTE_TOGGLE]: this.toggle,
          [RemoteAction.REMOTE_STOP]: this.stop,
          [RemoteAction.REMOTE_NEXT]: this.next,
          [RemoteAction.REMOTE_PREVIOUS]: this.previous,
        };
        act[c.action ?? -1]?.();
      }
    },
  };
}

export const audio = new AudioController();

/** Re-renders on every change but the passing of time. */
export function useAudio(): AudioController {
  useSyncExternalStore(audio.subscribe, audio.snapshot);
  return audio;
}

/** The position in whole seconds. */
export function useAudioSecond(): number {
  return useSyncExternalStore(audio.subscribeSecond, audio.second);
}
