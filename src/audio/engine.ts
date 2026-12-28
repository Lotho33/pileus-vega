// The sound itself: Vega's AudioPlayer, or an <audio> on the web build
// (web/shims/w3cmedia.tsx) — the same HTMLMediaElement either way. One per
// address: on Vega a player that failed on a source doesn't always take the
// next one.

import type {IComponentInstance} from '@amazon-devices/react-native-kepler';
import {AudioPlayer} from '@amazon-devices/react-native-w3cmedia';
import {mediaControlHandler, MediaKeyActions} from '../player/mediaKeys';
import {setSource} from './source';

export interface AudioEvents {
  /** Playing, paused, waiting, a position: ask the engine. */
  onChange: () => void;
  onEnded: () => void;
  onError: (message: string) => void;
}

const CHANGES = ['timeupdate', 'playing', 'pause', 'waiting', 'loadedmetadata', 'durationchange'];

export class AudioEngine {
  private el: AudioPlayer | null = null;
  private dead = false;
  /** Meant to play: a pause can come while the address is being set. */
  private wanted = false;
  private letGo: (() => void) | null = null;

  constructor(private readonly events: AudioEvents) {}

  async open(
    url: string,
    o: {startAt: number; rate: number; play: boolean; instance: IComponentInstance | null; keys: MediaKeyActions},
  ): Promise<void> {
    const a = new AudioPlayer();
    this.el = a;
    await a.initialize();
    if (this.dead) {
      a.deinitialize().catch(() => {});
      return;
    }
    a.autoplay = false;
    const on = (type: string, f: () => void) => a.addEventListener(type, () => !this.dead && f());
    CHANGES.forEach(type => on(type, this.events.onChange));
    on('ended', this.events.onEnded);
    on('error', () => this.events.onError((a as any).error?.message || `codice ${(a as any).error?.code ?? '?'}`));
    if (o.instance && (a as any).setMediaControlFocus) {
      // The remote's ⏯ ⏮ ⏭ go to the media session in focus.
      Promise.resolve(a.setMediaControlFocus(o.instance, mediaControlHandler(o.keys, a))).catch(() => {});
    }
    on('loadedmetadata', () => {
      if (o.startAt > 0) {
        a.currentTime = o.startAt;
        o.startAt = 0;
      }
      if (o.rate !== 1) {
        a.playbackRate = o.rate;
      }
    });
    this.wanted = o.play;
    const letGo = await setSource(
      a,
      url,
      message => !this.dead && this.events.onError(message),
      () => {
        if (!this.dead && this.wanted) {
          this.play();
        }
      },
    );
    if (this.dead) {
      letGo();
      return;
    }
    this.letGo = letGo;
  }

  play() {
    this.wanted = true;
    // Refused while loading, or replaced: the 'error' event says what matters.
    Promise.resolve(this.el?.play() as unknown).catch(() => {});
  }
  pause() {
    this.wanted = false;
    this.el?.pause();
  }
  get playing(): boolean {
    return !!this.el && !this.el.paused && !this.el.ended;
  }
  get position(): number {
    return this.el?.currentTime || 0;
  }
  get duration(): number {
    const d = this.el?.duration ?? 0;
    return Number.isFinite(d) ? d : 0;
  }
  seek(t: number) {
    if (this.el) {
      this.el.currentTime = t;
    }
  }
  setRate(r: number) {
    if (this.el) {
      this.el.playbackRate = r;
    }
  }
  destroy() {
    this.dead = true;
    const a = this.el;
    this.el = null;
    try {
      a?.pause();
    } catch {
      // Not ready yet: deinitialize is enough.
    }
    this.letGo?.();
    this.letGo = null;
    a?.deinitialize().catch(() => {});
  }
}
