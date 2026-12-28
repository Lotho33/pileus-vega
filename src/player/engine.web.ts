// The playback engine of the web build (Samsung Tizen TVs): the TV's own
// player (AVPlay, web/avplay.ts) first — it decodes in hardware whatever
// the TV supports, broadcast TS audio and interlaced video included, with no
// JavaScript in the media path. The Shaka engine (shakaEngine.ts, MSE over a
// <video>) takes over a source AVPlay can't take: request headers it can't
// send, or a stream it refuses to prepare. The screen sees one engine: same
// listeners, same subtitle store, same surface, whichever plays.

import type {IComponentInstance} from '@amazon-devices/react-native-kepler';
import {AvplayEngine, avplayAvailable, avplayCanSend} from '../../web/avplay';
import {
  EngineEvent,
  isHlsUrl,
  MediaKeyActions,
  PlayerEngine as ShakaEngine,
  shakaErrorText,
  Track,
} from './shakaEngine';
import {fragmentedAudio} from './fragmented';
import {PLAYBACK_SPEEDS} from './speed';
import {CueStore} from './subtitles';

export {isHlsUrl, shakaErrorText};
export type {EngineEvent, MediaKeyActions, Track};

type Impl = ShakaEngine | AvplayEngine;
type OpenOpts = {startAt?: number; headers?: Record<string, string>; isLive?: boolean};

const EVENTS: EngineEvent[] = [
  'timeupdate',
  'playing',
  'pause',
  'waiting',
  'ended',
  'error',
  'loadedmetadata',
  'resize',
  'tracks',
];

export class PlayerEngine {
  readonly cues = new CueStore();
  private impl: Impl | null = null;
  private listeners = new Map<EngineEvent, Set<(arg?: unknown) => void>>();
  private unsubscribe: (() => void)[] = [];
  private surface: string | null = null;
  private captions: string | null = null;
  private keys: {instance: IComponentInstance; actions: MediaKeyActions} | null = null;
  private muted = false;
  private rate = 1;
  private failedError = '';
  private opening = 0;

  constructor() {
    // For the TV's inspector (scripts/tv-cdp.mjs eval): the engine on screen.
    (globalThis as any).__pileusPlayer = this;
  }

  get lastError(): string {
    return this.impl?.lastError || this.failedError;
  }

  async init(): Promise<void> {
    // The engine is picked per source in open().
  }

  async attachMediaControls(instance: IComponentInstance, a: MediaKeyActions): Promise<void> {
    this.keys = {instance, actions: a};
    await this.impl?.attachMediaControls(instance as never, a);
  }

  on(type: EngineEvent, cb: (arg?: unknown) => void): () => void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(cb);
    return () => set?.delete(cb);
  }

  /** Makes `next` the engine on screen: events, surface and settings move to it. */
  private async use(next: Impl) {
    if (this.impl === next) {
      return;
    }
    await this.drop();
    this.impl = next;
    await next.init();
    for (const type of EVENTS) {
      this.unsubscribe.push(next.on(type, arg => this.listeners.get(type)?.forEach(cb => cb(arg))));
    }
    if (this.surface) {
      next.setSurface(this.surface);
    }
    if (this.captions) {
      next.setCaptions(this.captions);
    }
    if (this.keys) {
      await next.attachMediaControls(this.keys.instance as never, this.keys.actions);
    }
    next.setRate(this.rate);
    if (this.muted) {
      next.setMuted(true);
    }
  }

  private async drop() {
    this.unsubscribe.forEach(u => u());
    this.unsubscribe = [];
    const old = this.impl;
    this.impl = null;
    if (old) {
      if (this.surface) {
        old.clearSurface(this.surface);
      }
      await old.destroy().catch(() => {});
    }
  }

  async open(url: string, opts: OpenOpts = {}): Promise<void> {
    this.failedError = '';
    const mine = ++this.opening;
    const song = isHlsUrl(url) ? null : await fragmentedAudio(url, opts.headers);
    if (mine !== this.opening) {
      return; // closed, or another source asked for meanwhile
    }
    if (!song && avplayAvailable() && avplayCanSend(opts.headers)) {
      const av = this.impl instanceof AvplayEngine ? this.impl : new AvplayEngine(this.cues);
      await this.use(av);
      try {
        await av.open(url, opts);
        return;
      } catch (e) {
        // Not for the TV's player: the same source through Shaka.
        this.failedError = String((e as Error)?.message ?? e);
        console.warn(`[player] avplay refused the source (${this.failedError}); trying Shaka`);
      }
    }
    const shaka = this.impl instanceof ShakaEngine ? this.impl : new ShakaEngine(this.cues);
    await this.use(shaka);
    await shaka.open(song ?? url, opts);
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    this.impl?.setMuted(muted);
  }

  setRate(rate: number) {
    this.rate = rate;
    this.impl?.setRate(rate);
  }

  get playbackRate(): number {
    return this.impl?.playbackRate ?? this.rate;
  }

  get speeds(): number[] {
    return this.impl?.speeds ?? PLAYBACK_SPEEDS;
  }

  setSurface(handle: string) {
    this.surface = handle;
    this.impl?.setSurface(handle);
  }

  clearSurface(handle: string) {
    if (this.surface === handle) {
      this.surface = null;
    }
    this.impl?.clearSurface(handle);
  }

  setCaptions(handle: string) {
    this.captions = handle;
    this.impl?.setCaptions(handle);
  }

  play() {
    this.impl?.play();
  }

  pause() {
    this.impl?.pause();
  }

  get paused(): boolean {
    return this.impl?.paused ?? true;
  }

  get position(): number {
    return this.impl?.position ?? 0;
  }

  get duration(): number {
    return this.impl?.duration ?? 0;
  }

  get liveEdge(): number {
    return this.impl?.liveEdge ?? 0;
  }

  seek(t: number) {
    this.impl?.seek(t);
  }

  audioTracks(): Track[] {
    return this.impl?.audioTracks() ?? [];
  }

  selectAudio(id: string) {
    this.impl?.selectAudio(id);
  }

  videoTracks(): Track[] {
    return this.impl?.videoTracks() ?? [];
  }

  selectVideo(id: string) {
    this.impl?.selectVideo(id);
  }

  get videoSize(): {w: number; h: number} {
    return this.impl?.videoSize ?? {w: 0, h: 0};
  }

  textTracks(): Track[] {
    return this.impl?.textTracks() ?? [];
  }

  selectText(id: string | null) {
    this.impl?.selectText(id);
  }

  async destroy(): Promise<void> {
    this.opening++;
    this.listeners.clear();
    await this.drop();
    if ((globalThis as any).__pileusPlayer === this) {
      (globalThis as any).__pileusPlayer = null;
    }
  }
}
