// The Samsung TV's own player (webapis.avplay) behind the app's engine API
// (src/player/shakaEngine.ts has the same public shape). It plays what the
// TV's media pipeline plays — HLS, MPEG-TS with any broadcast audio (MP2,
// AC-3), interlaced video, MP4/MKV files — in hardware, with no JavaScript
// in the media path. The picture is a hardware plane under the web page, in
// the rectangle of the screen's KeplerVideoSurfaceView; while it plays the
// page is transparent except for the player (body.avplay, web/index.html).
//
// What AVPlay can't do, the facade (src/player/engine.web.ts) hands to the
// Shaka engine: arbitrary request headers, and anything AVPlay refuses to
// prepare.

import {loadDevicePrefs} from '../src/core/devicePrefs';
import type {EngineEvent, MediaKeyActions, Track} from '../src/player/shakaEngine';
import {qualityTier, tierLabel} from '../src/player/quality';
import {CueStore} from '../src/player/subtitles';
import {combineCaps, UpstreamSpeedMonitor} from '../src/player/upstream';
import {adaptiveInfo, hasVideo, parseRenditions, parseVariants, Rendition, Variant} from './hlsMaster';
import {surfaces} from './surfaces';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Subtitle tracks AVPlay can open. Measured on the 2018 Samsung: 32 play, at 33
 * prepareAsync takes the whole app down, with no error to catch. Past it the
 * source is refused here, and Shaka plays it with every language.
 */
const MAX_TEXT_TRACKS = 32;

type AvState = 'NONE' | 'IDLE' | 'READY' | 'PLAYING' | 'PAUSED';

function api(): any {
  return (window as any).webapis?.avplay ?? null;
}

export function avplayAvailable(): boolean {
  try {
    return !!api();
  } catch {
    return false;
  }
}

/** Headers AVPlay can send; any other one means the Shaka engine. */
const AVPLAY_HEADERS: Record<string, string> = {'user-agent': 'USER_AGENT', cookie: 'COOKIE'};

export function avplayCanSend(headers: Record<string, string> | undefined): boolean {
  return Object.keys(headers ?? {}).every(k => k.toLowerCase() in AVPLAY_HEADERS);
}

/** AVPlay draws in a 1920×1080 space whatever the page's size. */
const SPACE_W = 1920;
const SPACE_H = 1080;

let plane: HTMLElement | null = null;
/** The <object> AVPlay needs in the document before open(). */
function ensurePlane() {
  if (plane) {
    return;
  }
  plane = document.createElement('object');
  plane.setAttribute('type', 'application/avplayer');
  plane.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;z-index:-1;pointer-events:none';
  document.body.appendChild(plane);
}

function setPageTransparent(on: boolean) {
  document.documentElement.classList.toggle('avplay', on);
  document.body.classList.toggle('avplay', on);
}

function info(t: any): any {
  try {
    return typeof t.extra_info === 'string' ? JSON.parse(t.extra_info) : t.extra_info ?? {};
  } catch {
    return {};
  }
}

const SEEK_TIMEOUT_MS = 8000;
// A request or a callback that never answers (a proxy that takes the
// connection and stays silent, firmware that skips prepareAsync's callback)
// would keep open() pending for ever: the screen stays on the opening spinner
// and engine.web has no reject to fall back on.
const OPEN_TIMEOUT_MS = 15000;
// Buffering this long on a variant above the measured CDN cap → reopen under
// it; not more often than CAP_REOPEN_GAP_MS.
const STALL_REOPEN_MS = 2500;
const CAP_REOPEN_GAP_MS = 60000;
// A chosen track is asked for again this much later when the TV refused it
// (buffering) or still reports another one.
const TRACK_RETRY_MS = 700;
const TRACK_TRIES = 6;

/** `p`, or a reject naming `what` after `ms`: no await of open() may hang. */
function withDeadline<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what}: timeout`)), ms);
    p.then(
      v => {
        clearTimeout(t);
        resolve(v);
      },
      e => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

export class AvplayEngine {
  lastError = '';
  private listeners = new Map<EngineEvent, Set<(arg?: unknown) => void>>();
  private surface: string | null = null;
  private watcher: MutationObserver | null = null;
  private wantPlay = false;
  private prepared = false;
  private pos = 0;
  private lastTimeEmit = 0;
  private live = false;
  private url = '';
  private opts: {startAt?: number; headers?: Record<string, string>; isLive?: boolean} = {};
  private variants: Variant[] = [];
  private renditions: Rendition[] = [];
  /** A fixed quality from the menu (a height), 0 = automatic. */
  private fixedHeight = 0;
  // Real CDN speed (src/player/upstream.ts). AVPlay takes its bitrate range
  // before prepare only: the measured cap goes into ADAPTIVE_INFO at open,
  // and a stream that buffers on a variant above it is reopened under it.
  private upstream: UpstreamSpeedMonitor | null = null;
  private upstreamUrl = '';
  private upstreamCap = 0;
  /** The cap the open stream was prepared with (0 = none). */
  private openedCap = 0;
  private capReopenAt = 0;
  private stallTimer: ReturnType<typeof setTimeout> | null = null;
  // The tracks chosen (AVPlay's indexes; null: its own audio, no subtitles),
  // and what is still to be asked of the TV. On HLS it takes a choice only
  // once it plays: before, it keeps its first track without a word.
  private textOn: number | null = null;
  private textChosen: Track | null = null;
  private audioOn: number | null = null;
  private textPending = false;
  private audioPending = false;
  private trackTimer: ReturnType<typeof setTimeout> | null = null;
  private muted = false;
  private onVisibility = () => this.visibilityChanged();

  constructor(readonly cues: CueStore = new CueStore()) {}

  async init(): Promise<void> {
    ensurePlane();
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  // Media keys arrive as key events in a browser (PlayerScreen handles them).
  async attachMediaControls(_instance: unknown, _a: MediaKeyActions): Promise<void> {}

  on(type: EngineEvent, cb: (arg?: unknown) => void): () => void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(cb);
    return () => set?.delete(cb);
  }

  private emit(type: EngineEvent, arg?: unknown) {
    this.listeners.get(type)?.forEach(cb => cb(arg));
  }

  private state(): AvState {
    try {
      return api()?.getState() ?? 'NONE';
    } catch {
      return 'NONE';
    }
  }

  /** Opens `url` paused at `startAt`; rejects if the TV won't play it. */
  async open(
    url: string,
    opts: {startAt?: number; headers?: Record<string, string>; isLive?: boolean} = {},
  ): Promise<void> {
    const av = api();
    if (!av) {
      throw new Error('AVPlay non disponibile');
    }
    // The next episode: its list may be in another order.
    const next = url !== this.url;
    this.url = url;
    this.opts = opts;
    this.lastError = '';
    this.prepared = false;
    this.pos = opts.startAt && opts.startAt > 0 ? opts.startAt : 0;
    this.cues.remove(0, Infinity);
    this.close();

    // The master playlist's variants: the quality cap and menu. A media
    // playlist or a file gives none, and AVPlay picks on its own.
    this.variants = [];
    this.renditions = [];
    if (/\.m3u8($|\?)|\/playlist\//i.test(url)) {
      try {
        const res = await withDeadline(fetch(url, {headers: opts.headers}), OPEN_TIMEOUT_MS, 'playlist');
        if (res.ok) {
          const text = await res.text();
          this.variants = parseVariants(text);
          this.renditions = parseRenditions(text);
          this.live = !!opts.isLive || (!/#EXT-X-STREAM-INF/.test(text) && !/#EXT-X-ENDLIST/.test(text));
        }
      } catch {
        // AVPlay will say whether the stream is reachable.
      }
    }
    if (!this.variants.length) {
      this.live = !!opts.isLive;
    }
    const texts = this.renditions.filter(r => r.type === 'SUBTITLES').length;
    if (texts > MAX_TEXT_TRACKS) {
      throw new Error(`troppi sottotitoli per il lettore della TV (${texts})`);
    }

    av.open(url);
    for (const [k, v] of Object.entries(opts.headers ?? {})) {
      const prop = AVPLAY_HEADERS[k.toLowerCase()];
      if (prop) {
        av.setStreamingProperty(prop, v);
      }
    }
    const prefs = await loadDevicePrefs();
    if (url !== this.upstreamUrl) {
      this.startUpstream(url);
      // Known already (the pre-buffer is metered too): open on it.
      this.upstreamCap = this.upstream && !this.live ? await this.upstream.first(1200) : 0;
    }
    this.openedCap = this.fixedHeight ? 0 : this.upstreamCap;
    const adaptive = adaptiveInfo(this.variants, combineCaps(prefs.maxVideoHeight, this.openedCap), this.fixedHeight);
    if (adaptive) {
      try {
        av.setStreamingProperty('ADAPTIVE_INFO', adaptive);
      } catch {
        // Older firmware: AVPlay's own choice.
      }
    }
    // Start once a little is in; the rest keeps filling while it plays.
    try {
      av.setBufferingParam('PLAYER_BUFFER_FOR_PLAY', 'PLAYER_BUFFER_SIZE_IN_SECOND', this.live ? 4 : 3);
      av.setBufferingParam('PLAYER_BUFFER_FOR_RESUME', 'PLAYER_BUFFER_SIZE_IN_SECOND', this.live ? 6 : 5);
    } catch {
      // Defaults.
    }
    av.setListener({
      onbufferingstart: () => {
        this.emit('waiting');
        this.watchStall();
      },
      onbufferingcomplete: () => {
        this.clearStallTimer();
        if (this.state() === 'PLAYING') {
          this.emit('playing');
        }
      },
      oncurrentplaytime: (ms: number) => {
        // While a seek runs AVPlay still reports the old time: keeping it
        // made the next ←/→ start from before the jump (seeks lost).
        if (this.seekingTo !== null) {
          return;
        }
        this.pos = ms / 1000;
        const now = Date.now();
        if (now - this.lastTimeEmit >= 250) {
          this.lastTimeEmit = now;
          this.emit('timeupdate');
        }
      },
      onstreamcompleted: () => {
        this.wantPlay = false;
        this.emit('ended');
      },
      onerror: (e: unknown) => {
        this.lastError = `Lettore TV: ${String(e)}`;
        console.warn(`[player] avplay error ${String(e)}`);
        this.emit('error');
      },
      onevent: () => {},
      onsubtitlechange: (duration: number, text: string) => {
        // AVPlay hands each cue as it comes due: kept for its duration in
        // the app's store, drawn like Shaka's (profile style).
        const t = this.pos;
        this.cues.remove(0, t - 30);
        this.cues.append([
          {
            startTime: t,
            endTime: t + Math.max(0.5, Number(duration) / 1000),
            payload: String(text ?? '').replace(/<br\s*\/?>/gi, '\n'),
          },
        ]);
      },
      ondrmevent: () => {},
    });
    this.placePlane();
    await withDeadline(
      new Promise<void>((resolve, reject) =>
        av.prepareAsync(resolve, (e: unknown) => reject(new Error(`Lettore TV: ${String(e)}`))),
      ),
      OPEN_TIMEOUT_MS,
      'prepare',
    );
    this.prepared = true;
    if (!this.live && opts.startAt && opts.startAt > 0) {
      // A seek whose callback never comes is not worth losing the picture:
      // AVPlay lands where it lands (runSeek guards the same way).
      await withDeadline(
        new Promise<void>(resolve => av.seekTo(Math.round(opts.startAt! * 1000), resolve, () => resolve())),
        SEEK_TIMEOUT_MS,
        'seek',
      ).catch(() => {});
    }
    if (next) {
      this.audioOn = null;
      const c = this.textOn === null ? null : this.textChosen;
      const same =
        c && this.textTracks().find(t => t.label === c.label && t.language === c.language && !!t.forced === !!c.forced);
      this.textOn = same ? Number(same.id.slice(1)) : null;
    }
    // Every open starts on the TV's own tracks: the chosen ones are asked for
    // again as it starts playing. Silent until then, or the first subtitle of
    // the list shows in the place of the chosen one.
    this.textPending = this.textOn !== null;
    this.audioPending = this.audioOn !== null;
    try {
      av.setSilentSubtitle(true);
    } catch {
      // No subtitle support on this stream.
    }
    this.emit('loadedmetadata');
    this.emit('resize');
    this.emit('tracks');
    if (this.wantPlay || this.surface) {
      this.play();
    }
  }

  private close() {
    this.clearStallTimer();
    this.clearTrackTimer();
    this.seekingTo = null;
    this.pendingSeek = null;
    const av = api();
    if (!av) {
      return;
    }
    try {
      if (this.state() !== 'NONE') {
        av.stop();
        av.close();
      }
    } catch {
      // Already closed.
    }
  }

  /** The plane in the surface box's rectangle (the box encodes "Formato"). */
  private placePlane() {
    const av = api();
    const box = this.surface ? surfaces.get(this.surface) : null;
    if (!av || !box) {
      return;
    }
    const r = box.getBoundingClientRect();
    const sx = SPACE_W / (window.innerWidth || SPACE_W);
    const sy = SPACE_H / (window.innerHeight || SPACE_H);
    const x = Math.round(r.left * sx);
    const y = Math.round(r.top * sy);
    const w = Math.round(r.width * sx);
    const h = Math.round(r.height * sy);
    const full = x <= 0 && y <= 0 && x + w >= SPACE_W && y + h >= SPACE_H;
    try {
      // A box that is the whole screen is "fit" before the picture's size
      // is known: letterbox. Any other box already has the picture's shape
      // (or the forced 16:9/4:3), so the picture fills it.
      av.setDisplayMethod(
        full && !this.oversized(w, h) ? 'PLAYER_DISPLAY_MODE_LETTER_BOX' : 'PLAYER_DISPLAY_MODE_FULL_SCREEN',
      );
      av.setDisplayRect(x, y, w, h);
    } catch {
      // "Riempi" boxes reach past the screen, which some firmware refuses:
      // the visible part, letterboxed.
      try {
        av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');
        av.setDisplayRect(Math.max(0, x), Math.max(0, y), Math.min(SPACE_W, w), Math.min(SPACE_H, h));
      } catch {
        // Keep the last rectangle.
      }
    }
  }

  /** A box larger than the screen ("Riempi") or stretched over it ("Allunga"). */
  private oversized(w: number, h: number): boolean {
    const {w: vw, h: vh} = this.videoSize;
    if (w > SPACE_W || h > SPACE_H) {
      return true;
    }
    return vw > 0 && vh > 0 && Math.abs(vw / vh - SPACE_W / SPACE_H) > 0.02;
  }

  setMuted(muted: boolean) {
    // AVPlay has no mute of its own: the TV's sound, restored on destroy.
    this.muted = muted;
    try {
      (window as any).tizen?.tvaudiocontrol?.setMute(muted);
    } catch {
      // Not allowed on this firmware.
    }
  }

  /**
   * Normal speed only. Measured on the 2018 Samsung: setSpeed refuses 0.5 and
   * 0.75, takes 1.25 and 1.5 and goes on at 1, and at 2 the picture skips,
   * freezes and falls back.
   */
  readonly speeds = [1];

  setRate(_rate: number) {}

  get playbackRate(): number {
    return 1;
  }

  setSurface(handle: string) {
    this.surface = handle;
    setPageTransparent(true);
    this.placePlane();
    // "Formato" changes restyle the box: follow it.
    this.watcher?.disconnect();
    const box = surfaces.get(handle);
    if (box && typeof MutationObserver !== 'undefined') {
      this.watcher = new MutationObserver(() => this.placePlane());
      this.watcher.observe(box, {attributes: true, attributeFilter: ['style', 'class']});
    }
    if (this.wantPlay) {
      this.play();
    }
  }

  clearSurface(handle: string) {
    if (this.surface === handle) {
      this.surface = null;
      this.watcher?.disconnect();
      this.watcher = null;
      setPageTransparent(false);
    }
  }

  setCaptions(_handle: string) {}

  play() {
    this.wantPlay = true;
    const st = this.state();
    if (this.surface && this.prepared && (st === 'READY' || st === 'PAUSED')) {
      try {
        api().play();
        this.applyTracks();
        this.emit('playing');
      } catch (e) {
        this.lastError = `Lettore TV: ${String(e)}`;
        this.emit('error');
      }
    }
  }

  pause() {
    this.wantPlay = false;
    if (this.state() === 'PLAYING') {
      try {
        api().pause();
      } catch {
        // Not pausable now (seeking): the next state change reports it.
      }
    }
    this.emit('pause');
  }

  get paused(): boolean {
    return this.state() !== 'PLAYING';
  }

  get position(): number {
    return this.pos;
  }

  get duration(): number {
    if (this.live || !this.prepared) {
      return 0;
    }
    try {
      const d = api().getDuration() / 1000;
      return Number.isFinite(d) && d > 0 ? d : 0;
    } catch {
      return 0;
    }
  }

  /** The live window's end, in seconds; 0 outside live. */
  get liveEdge(): number {
    if (!this.live || !this.prepared) {
      return 0;
    }
    try {
      const [, end] = String(api().getStreamingProperty('GET_LIVE_DURATION') ?? '')
        .split('|')
        .map(Number);
      return end > 0 ? end / 1000 : 0;
    } catch {
      return 0;
    }
  }

  seek(t: number) {
    if (!this.prepared) {
      return;
    }
    const d = this.duration;
    const to = Math.max(0, d > 0 ? Math.min(t, d - 1) : t);
    this.pos = to;
    this.cues.remove(0, Infinity);
    // AVPlay refuses a seekTo while one is still running (an HLS seek takes
    // a while): presses made meanwhile were dropped. One at a time; the
    // latest target waits and goes when the running one is done.
    if (this.seekingTo !== null) {
      this.pendingSeek = to;
      return;
    }
    this.runSeek(to);
  }

  private seekingTo: number | null = null;
  private pendingSeek: number | null = null;

  private runSeek(to: number) {
    this.seekingTo = to;
    const done = () => {
      if (this.seekingTo !== to) {
        return;
      }
      this.seekingTo = null;
      const next = this.pendingSeek;
      this.pendingSeek = null;
      if (next !== null && next !== to) {
        this.runSeek(next);
        return;
      }
      this.emit('timeupdate');
    };
    try {
      api().seekTo(Math.round(to * 1000), done, done);
    } catch {
      // Not seekable (some lives).
      this.seekingTo = null;
      this.pendingSeek = null;
      return;
    }
    // Never stuck if AVPlay doesn't call back.
    setTimeout(done, SEEK_TIMEOUT_MS);
  }

  private trackList(type: 'AUDIO' | 'VIDEO' | 'TEXT'): any[] {
    if (!this.prepared) {
      return [];
    }
    try {
      return (api().getTotalTrackInfo() ?? []).filter((t: any) => t.type === type);
    } catch {
      return [];
    }
  }

  /**
   * The playlist's renditions of `type`, when they line up one to one with
   * AVPlay's tracks (same count): their names and language codes.
   */
  private named(type: Rendition['type'], count: number): Rendition[] {
    const r = this.renditions.filter(x => x.type === type);
    return r.length === count ? r : [];
  }

  private currentIndex(type: 'AUDIO' | 'VIDEO' | 'TEXT'): number {
    try {
      const cur = (api().getCurrentStreamInfo() ?? []).find((t: any) => t.type === type);
      return cur ? Number(cur.index) : -1;
    } catch {
      return -1;
    }
  }

  audioTracks(): Track[] {
    const cur = this.currentIndex('AUDIO');
    const list = this.trackList('AUDIO');
    const named = this.named('AUDIO', list.length);
    return list.map((t, i) => {
      const x = info(t);
      const lang = named[i]?.language || x.language || x.track_lang || '';
      return {
        id: `a${t.index}`,
        label: named[i]?.name || lang || `Traccia ${i + 1}`,
        language: lang,
        // On its way: said as chosen, or the screen asks for it over and over.
        active: Number(t.index) === (this.audioPending ? this.audioOn : cur),
      };
    });
  }

  selectAudio(id: string) {
    this.audioOn = Number(id.slice(1));
    this.audioPending = true;
    this.applyTracks();
    this.emit('tracks');
  }

  private clearTrackTimer() {
    if (this.trackTimer) {
      clearTimeout(this.trackTimer);
      this.trackTimer = null;
    }
  }

  /**
   * Asks the TV for the chosen tracks it hasn't been given yet; before it
   * plays, play() comes back here. `taken`: times it took the audio without
   * reporting it.
   */
  private applyTracks(tries = TRACK_TRIES, taken = 0) {
    this.clearTrackTimer();
    const st = this.state();
    if (!this.prepared || (st !== 'PLAYING' && st !== 'PAUSED') || !(this.audioPending || this.textPending)) {
      return;
    }
    const av = api();
    let again = false;
    if (this.audioPending && this.audioOn !== null) {
      if (taken >= 2 || this.currentIndex('AUDIO') === this.audioOn) {
        this.audioPending = false;
      } else {
        again = true;
        try {
          av.setSelectTrack('AUDIO', this.audioOn);
          taken++;
        } catch (e) {
          console.warn(`[player] avplay audio switch failed ${String(e)}`);
        }
      }
    }
    if (this.textPending && this.textOn !== null) {
      try {
        av.setSelectTrack('TEXT', this.textOn);
        av.setSilentSubtitle(false);
        this.cues.remove(0, Infinity);
        this.cues.setTextVisibility(true);
        this.textPending = false;
        console.log(`[player] avplay subtitle ${this.textOn}, the TV reports ${this.currentIndex('TEXT')}`);
      } catch (e) {
        console.warn(`[player] avplay subtitle switch failed ${String(e)}`);
        again = true;
      }
    }
    if (again && tries > 1) {
      this.trackTimer = setTimeout(() => this.applyTracks(tries - 1, taken), TRACK_RETRY_MS);
      return;
    }
    // Refused for good: the menu says what really plays.
    if (this.audioPending) {
      this.audioPending = false;
      this.audioOn = null;
    }
    if (this.textPending) {
      this.textPending = false;
      this.textOn = null;
    }
    if (tries < TRACK_TRIES) {
      this.emit('tracks');
    }
  }

  /** 'auto' first, then one entry per quality tier (from the master playlist), best first. */
  videoTracks(): Track[] {
    const video = this.variants.filter(hasVideo).filter(v => v.height > 0);
    const byTier = new Map<number, Variant>();
    for (const v of video) {
      const tier = qualityTier(v.width, v.height);
      const cur = byTier.get(tier);
      if (!cur || v.bandwidth > cur.bandwidth) {
        byTier.set(tier, v);
      }
    }
    const tiers = [...byTier.keys()].sort((a, b) => b - a);
    if (tiers.length < 2) {
      return [];
    }
    const size = this.videoSize;
    const playing = size.h > 0 ? qualityTier(size.w, size.h) : 0;
    return [
      {
        id: 'auto',
        label: !this.fixedHeight && playing ? `Automatica (${tierLabel(playing)})` : 'Automatica',
        language: '',
        active: !this.fixedHeight,
      },
      ...tiers.map(h => {
        const v = byTier.get(h)!;
        const parts = [tierLabel(h)];
        if (v.frameRate > 0) {
          parts.push(`${Math.round(v.frameRate)} fps`);
        }
        parts.push(`${(v.bandwidth / 1e6).toFixed(1)} Mbps`);
        return {
          id: `v${h}`,
          label: parts.join(' · '),
          language: '',
          active: qualityTier(this.fixedHeightWidth(), this.fixedHeight) === h,
        };
      }),
    ];
  }

  private fixedHeightWidth(): number {
    const v = this.variants.find(x => x.height === this.fixedHeight);
    return v?.width ?? 0;
  }

  private startUpstream(url: string) {
    this.upstream?.stop();
    this.upstreamUrl = url;
    this.upstreamCap = 0;
    const monitor = UpstreamSpeedMonitor.forStream(
      url,
      h => {
        if (monitor === this.upstream) {
          this.upstreamCap = h;
        }
      },
      () => this.prepared && !this.fixedHeight && this.state() === 'PLAYING',
    );
    this.upstream = monitor;
    monitor?.start();
  }

  private clearStallTimer() {
    if (this.stallTimer) {
      clearTimeout(this.stallTimer);
      this.stallTimer = null;
    }
  }

  /**
   * Buffering on automatic quality: if it lasts and AVPlay is on a variant
   * taller than the CDN carries, reopen under the cap (at most once a
   * minute). A short wait after a seek is normal and left alone.
   */
  private watchStall() {
    this.clearStallTimer();
    this.upstream?.poke();
    if (this.live || this.fixedHeight || !this.prepared) {
      return;
    }
    this.stallTimer = setTimeout(() => {
      this.stallTimer = null;
      const cap = this.upstreamCap;
      if (!cap || (this.openedCap && cap >= this.openedCap) || Date.now() - this.capReopenAt < CAP_REOPEN_GAP_MS) {
        return;
      }
      let playing = 0;
      try {
        const t = (api().getCurrentStreamInfo() ?? []).find((x: any) => x.type === 'VIDEO');
        playing = Number(JSON.parse(t?.extra_info ?? '{}').Height) || 0;
      } catch {
        playing = 0;
      }
      if (playing <= cap) {
        return;
      }
      console.log(`[pileus/perf] avplay: buffering at ${playing}p, CDN carries ${cap}p: reopening capped`);
      this.capReopenAt = Date.now();
      this.reopenHere();
    }, STALL_REOPEN_MS);
  }

  /** Reopens the stream where it is (a live at its edge), playing if it was. */
  private reopenHere() {
    const at = this.live ? 0 : this.pos;
    const resume = this.wantPlay;
    this.open(this.url, {...this.opts, startAt: at})
      .then(() => {
        if (resume) {
          this.play();
        }
      })
      .catch(e => {
        this.lastError = String(e?.message ?? e);
        this.emit('error');
      });
  }

  /**
   * AVPlay takes its bitrate range before prepare only: a new quality
   * reopens the stream where it is (a live at its edge).
   */
  selectVideo(id: string) {
    let height = 0;
    if (id !== 'auto') {
      const tier = Number(id.slice(1));
      const best = this.variants
        .filter(hasVideo)
        .filter(v => v.height > 0 && qualityTier(v.width, v.height) === tier)
        .sort((a, b) => b.bandwidth - a.bandwidth)[0];
      height = best?.height ?? 0;
    }
    if (height === this.fixedHeight) {
      return;
    }
    this.fixedHeight = height;
    this.reopenHere();
    this.emit('tracks');
  }

  get videoSize(): {w: number; h: number} {
    // The current stream's own info: its VIDEO index counts within the
    // variant playing, not getTotalTrackInfo's list (0 was the 720p one
    // while the list's 0 was 480p).
    let t: any = null;
    if (this.prepared) {
      try {
        t = (api().getCurrentStreamInfo() ?? []).find((x: any) => x.type === 'VIDEO') ?? null;
      } catch {
        t = null;
      }
    }
    if (!t) {
      return {w: 0, h: 0};
    }
    const x = info(t);
    return {w: Number(x.Width) || 0, h: Number(x.Height) || 0};
  }

  textTracks(): Track[] {
    const list = this.trackList('TEXT');
    // Same count but another order would put "forced" on the wrong one.
    const isForced = (t: any) => /^forced/i.test(String(info(t).track_lang ?? ''));
    const byOrder = this.named('SUBTITLES', list.length);
    const named = list.some((t, i) => isForced(t) && byOrder[i] && !byOrder[i].forced) ? [] : byOrder;
    return list.map((t, i) => {
      const x = info(t);
      const lang = named[i]?.language || x.track_lang || x.language || '';
      return {
        id: `t${t.index}`,
        label: named[i]?.name || lang || `Sottotitoli ${i + 1}`,
        language: lang,
        active: this.textOn === Number(t.index),
        forced: named[i]?.forced || /^forced/i.test(String(x.track_lang ?? '')),
      };
    });
  }

  selectText(id: string | null) {
    this.textChosen = this.textTracks().find(t => t.id === id) ?? null;
    this.textOn = id === null ? null : Number(id.slice(1));
    this.textPending = id !== null;
    try {
      // The one before goes at once, also while the new one is on its way.
      api().setSilentSubtitle(true);
    } catch (e) {
      console.warn(`[player] avplay subtitles off failed ${String(e)}`);
    }
    this.cues.remove(0, Infinity);
    this.cues.setTextVisibility(id !== null);
    this.applyTracks();
    this.emit('tracks');
  }

  /** The TV pauses apps it hides (Home, source change): AVPlay must let go of the decoder and take it back. */
  private visibilityChanged() {
    const av = api();
    if (!av || !this.prepared) {
      return;
    }
    try {
      if (document.hidden) {
        av.suspend();
      } else {
        av.restore();
      }
    } catch {
      // Nothing playing to suspend.
    }
  }

  async destroy(): Promise<void> {
    this.listeners.clear();
    this.clearStallTimer();
    this.upstream?.stop();
    this.upstream = null;
    this.upstreamUrl = '';
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.watcher?.disconnect();
    this.watcher = null;
    this.close();
    this.prepared = false;
    if (this.muted) {
      this.setMuted(false);
    }
    setPageTransparent(false);
  }
}
