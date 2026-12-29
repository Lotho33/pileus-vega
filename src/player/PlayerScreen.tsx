// Full-screen player (pileus-player playback_screen for TV, reduced to the
// essentials): resolve → open → overlay with seek bar and controls, the
// settings panel (player_settings_panel.dart: Audio — which also lists the
// item's languages, i.e. its sources —, Video quality, Formato, Sottotitoli,
// and Sorgente for live), Continue Watching heartbeat, live mode, and the
// "playing on another device" take-over. Episodes: previous/next in the
// overlay, the "Prossimo episodio" countdown (20 s into the ending, or the last 30 s)
// with auto-advance, intro/outro/recap skip buttons from `skip_times`, and the
// Continue Watching roll-forward to the next episode near the end. Past
// 80% the next episode is resolved in the background (EpisodePrefetcher);
// when it has no source at all its page opens instead (onOpenEpisode).
// A stall watchdog nudges, then reopens, a stream whose position stopped
// moving (playback_screen/view.dart's _armStallWatchdog); live streams also
// get a "Riavvia" button that rebuilds the player from scratch. A playback
// error waits 6 s before showing (most are one failed segment the player
// gets past); an HTTP 409 from the proxy means another device took the
// profile's playback and goes straight to the take-over prompt.
//
// Remote, overlay hidden: ←/→ seek (a held key previews and seeks once on
// release), OK pauses/resumes, ↑/↓ show the overlay. While a skip button or
// the countdown is up it holds focus instead (←/→ move between its buttons).
// Back: closes the panel, then hides the overlay, then leaves (saving the
// position).

import React, {forwardRef, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {
  Animated,
  findNodeHandle,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import {Text} from '../components/Text';
import {MetaWithKind} from '../components/MetaWithKind';
import {
  TVFocusGuideView,
  useKeplerAppStateManager,
  useKeplerBackHandler,
  useTVEventHandler,
} from '@amazon-devices/react-native-kepler';
import {KeplerCaptionsView, KeplerVideoSurfaceView} from '@amazon-devices/react-native-w3cmedia';
import {FocusButton} from '../components/FocusButton';
import {Gradient} from '../components/Gradient';
import {Icon, IconName} from '../components/Icon';
import {mycelium} from '../core/api';
import {numberingOf} from '../core/episodeNumbering';
import {
  attachRemotePlayer,
  detachRemotePlayer,
  remoteAccessAsking,
  remoteChanged,
  RemotePlayerControl,
} from '../core/remote';
import {deleteProgress, updateProgress} from '../core/cwOffline';
import {focusSoon} from '../core/focus';
import * as perf from '../core/perf';
import {AudioLangPref, languageNotice, parsePreferredLanguage, sourceMemory} from '../core/language';
import {forcedTrackFor, heardLanguage, isForced} from './forcedSubs';
import {fullCoverUrl, isAudioPlugin} from '../core/covers';
import {nextRepeat, queueOrder, queueStep, REPEAT_LABELS, RepeatMode} from '../audio/playerQueue';
import {recentSongs} from '../audio/recentSongs';
import {backdropSrc} from '../core/images';
import {FadeIn, FocusTint, PopIn, Presence, useFocusScale} from '../components/Motion';
import {NEXT_NEVER, parseAutoplay} from '../core/autoplay';
import {argbToCss, parseSubtitleStyle} from '../core/prefs';
import {useAuth} from '../state/auth';
import {colors, px, scaledStyles} from '../theme';
import {MediaKeyActions, PlayerEngine, Track} from './engine';
import {episodeBadge} from '../home/model';
import type {OpenTarget} from '../home/model';
import type {ResolveResponse} from '../gen/media';
import {RemoteAction, RemotePlayerState_Phase} from '../gen/media';
import {
  activeSkip,
  CW_DROP,
  EpisodePrefetcher,
  NoSourceError,
  CW_ROLL_FORWARD,
  episodeTitle,
  hasNextEpisode,
  hasPrevEpisode,
  loadEpisodeNav,
  MIN_DURATION_FOR_END_LOGIC_SEC,
  nextEpisodeTick,
  parseSkipTimes,
  requestForEpisode,
  ROLL_FORWARD_START_SEC,
  sameSeasonNext,
  SkipInterval,
  SKIP_LABELS,
  stepEpisode,
  streamIdForNext,
} from './episodes';
import {
  classifyResolveError,
  fmtClock,
  isSong,
  markStarted,
  PlayRequest,
  resolveWithRetry,
  saveProgress,
} from './session';
import {PLAYBACK_SPEEDS, playbackSpeedLabel} from './speed';
import {getViewMode, setViewMode, surfaceBox, ViewMode, VIEW_MODES} from './viewMode';
import {LiveFailover} from './liveFailover';
import {advanceContinueWatching, isEpisodeOfSeries} from './cwAdvance';
import {AutoSkip} from './autoSkip';
import {StillWatchingGuard, stillWatchingMessage} from './stillWatching';
import {InfoPanel} from './InfoPanel';
import {loadPlayerInfo, PlayerInfo, playerInfoBase} from './playerInfo';
import {Spinner} from '../components/Spinner';

const HIDE_AFTER_MS = 5000;
const HEARTBEAT_MS = 10000;
const SEEK_STEP = 10;
const SEEK_STEP_HELD = 30;
const HELD_AFTER = 6;
const HELD_COMMIT_MS = 900;
// Stall watchdog (view.dart): check every 4 s; act after this long without
// the position moving (buffering gets the longer leash).
const STALL_CHECK_MS = 4000;
const STALL_LIVE_MS = {buffering: 18000, frozen: 9000};
const STALL_VOD_MS = {buffering: 25000, frozen: 15000};
const ERROR_GRACE_MS = 6000;
const SKIP_COLORS = {
  op: 'rgba(245,166,35,0.75)',
  ed: 'rgba(123,97,255,0.75)',
  recap: 'rgba(67,160,71,0.75)',
};

type Phase =
  | {kind: 'resolving'; message: string}
  | {kind: 'opening'}
  | {kind: 'playing'}
  | {kind: 'error'; message: string}
  | {kind: 'elsewhere'; message: string};

type Panel = null | 'master' | 'audio' | 'video' | 'format' | 'speed' | 'text' | 'source' | 'queue';

interface PanelItem {
  key: string;
  label: string;
  active?: boolean;
  /** A section label, not selectable. */
  heading?: boolean;
  onPress?: () => void;
}

const ControlButton = forwardRef<View, {icon?: IconName; label?: string; onPress: () => void; onFocus?: () => void}>(
  function ControlButton({icon, label, onPress, onFocus}, ref) {
    const [focused, setFocused] = useState(false);
    // The fill switches with the icon's colour (a fading fill under an icon
    // that had already turned dark showed a grey blot); the growth eases.
    const zoom = useFocusScale(focused, 1.08);
    return (
      <Animated.View collapsable={false} style={{transform: [{scale: zoom}]}}>
        <Pressable
          ref={ref}
          accessibilityLabel={label ?? icon}
          onFocus={() => {
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => {
            setFocused(false);
          }}
          onPress={onPress}
          style={[styles.ctrl, label ? styles.ctrlWide : null, focused && styles.ctrlFocused]}>
          {icon ? <Icon name={icon} size={px(36)} color={focused ? colors.bg : colors.textHigh} /> : null}
          {label ? <Text style={[styles.ctrlText, focused && styles.ctrlTextFocused]}>{label}</Text> : null}
        </Pressable>
      </Animated.View>
    );
  },
);

/** How far from the resume point the first positions may land (keyframes). */
const RESUME_SLACK_SEC = 10;
/** Still at the end of a finished file: not moved back by ←. */
const AT_END_SEC = 2;

/** The skip and countdown buttons (skip_intro_button.dart). */
const PromptButton = forwardRef<
  View,
  {
    icon: IconName;
    label?: string;
    primary?: boolean;
    onPress: () => void;
    onFocusChange: (on: boolean) => void;
    /** Where ↓ goes while it's on screen (the seek bar): the nearest view below is a button past it. */
    down?: React.RefObject<View | null>;
  }
>(function PromptButton({icon, label, primary, onPress, onFocusChange, down}, ref) {
  const [below, setBelow] = useState<number | undefined>(undefined);
  useEffect(() => setBelow(down ? findNodeHandle(down.current) ?? undefined : undefined), [down]);
  const [focused, setFocused] = useState(false);
  const zoom = useFocusScale(focused, 1.05);
  return (
    <Animated.View collapsable={false} style={{transform: [{scale: zoom}]}}>
      <Pressable
        ref={ref}
        accessibilityLabel={label ?? 'Chiudi'}
        {...({nextFocusDown: below} as object)}
        onFocus={() => {
          setFocused(true);
          onFocusChange(true);
        }}
        onBlur={() => {
          setFocused(false);
          onFocusChange(false);
        }}
        onPress={onPress}
        style={[
          label ? styles.prompt : styles.promptClose,
          primary && styles.promptPrimary,
          focused && styles.promptFocused,
        ]}>
        <Icon
          name={icon}
          size={px(label ? (primary ? 36 : 44) : 32)}
          color={primary && !focused ? colors.bg : label || focused ? colors.textHigh : colors.textMid}
        />
        {label ? (
          <Text
            style={[
              styles.promptText,
              primary && styles.promptTextPrimary,
              primary && !focused && styles.promptTextDark,
            ]}>
            {label}
          </Text>
        ) : null}
      </Pressable>
    </Animated.View>
  );
});

/** Two track lists that show the same thing (the engine rebuilds them). */
function sameTracks(a: Track[], b: Track[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every((t, i) => {
    const o = b[i];
    return (
      t.id === o.id &&
      t.label === o.label &&
      t.language === o.language &&
      !!t.active === !!o.active &&
      !!t.forced === !!o.forced
    );
  });
}

function PanelRow({
  label,
  value,
  active,
  first,
  onPress,
}: {
  label: string;
  /** Master rows: the current choice, with a chevron. */
  value?: string;
  active?: boolean;
  first: boolean;
  onPress: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const ref = useRef<View>(null);
  useEffect(() => (first ? focusSoon(() => ref.current) : undefined), [first]);
  const zoom = useFocusScale(focused, 1.02);
  return (
    <Animated.View collapsable={false} style={{transform: [{scale: zoom}]}}>
      <Pressable
        ref={ref}
        onFocus={() => {
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
        }}
        onPress={onPress}
        style={styles.row}>
        <FocusTint on={focused} inset={px(2)} style={styles.rowFocused} />
        <Text style={[styles.rowText, (focused || active) && styles.rowTextOn]} numberOfLines={1}>
          {label}
        </Text>
        {value !== undefined ? (
          <>
            <Text style={styles.rowValue} numberOfLines={1}>
              {value}
            </Text>
            <Icon name="chevronRight" size={px(28)} color={focused ? colors.textHigh : colors.textLow} />
          </>
        ) : active ? (
          <Text style={styles.check}>✓</Text>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

export function PlayerScreen({
  request,
  onExit,
  onOpenEpisode,
}: {
  request: PlayRequest;
  onExit: () => void;
  /** The next/previous episode has no source: show its page instead. */
  onOpenEpisode?: (target: OpenTarget) => void;
}) {
  useEffect(() => perf.enterScreen('player'), []);
  // Play → first frame, for the profiling summary.
  const firstFrame = useRef<(() => void) | null>(null);
  const keplerBack = useKeplerBackHandler();
  const appState = useKeplerAppStateManager();
  const [req, setReq] = useState(request);
  const [phase, setPhase] = useState<Phase>({kind: 'resolving', message: ''});
  const [paused, setPaused] = useState(false);
  // "Stai ancora guardando?" up (stillWatching.ts): paused at an episode
  // boundary, waiting for an answer.
  const [asking, setAsking] = useState(false);
  const stillWatching = useRef(new StillWatchingGuard());
  const [buffering, setBuffering] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [overlay, setOverlay] = useState(true);
  const [panel, setPanel] = useState<Panel>(null);
  // The info panel ((i) button / Info key): what is playing, the video going
  // on beside it (InfoPanel). `details` completes it from the plugin.
  const [info, setInfo] = useState<{base: PlayerInfo; details: Promise<PlayerInfo>} | null>(null);
  const [audio, setAudio] = useState<Track[]>([]);
  const [text, setText] = useState<Track[]>([]);
  const [video, setVideo] = useState<Track[]>([]);
  const [viewMode, setMode] = useState<ViewMode>(getViewMode());
  // This player session's speed (speed.ts): kept across its episodes.
  const [speed, setSpeed] = useState(1);
  const speedRef = useRef(1);
  const [videoSize, setVideoSize] = useState({w: 0, h: 0});
  const {width: W, height: H} = useWindowDimensions();
  const listen = !!req.listen || isAudioPlugin(req.pluginId);
  const song = isSong(req);
  const coverSize = Math.round(H * 0.5);
  const {profile, session} = useAuth();
  const prefsJson = profile?.preferencesJson ?? '';
  const autoplay = useMemo(() => parseAutoplay(prefsJson), [prefsJson]);
  // Something to listen to moves on as it always did.
  const nextSec = listen ? null : autoplay.nextEpisodeSec;
  const nextSecRef = useRef(nextSec);
  nextSecRef.current = nextSec;
  // Memoised: this render runs on every timeupdate (~4 a second) and both
  // parses would run JSON.parse on the profile's blob each time.
  const subStyle = useMemo(() => parseSubtitleStyle(prefsJson, session.deviceId), [prefsJson, session.deviceId]);
  const [subText, setSubText] = useState('');
  const [preview, setPreview] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [skips, setSkips] = useState<SkipInterval[]>([]);
  const [skipDismissed, setSkipDismissed] = useState<SkipInterval | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  // "Salta la sigla da solo": the seconds left, shown on the skip button.
  const autoSkip = useRef(new AutoSkip());
  const [skipLeft, setSkipLeft] = useState<number | null>(null);
  /** Where this stream resumes, until the position gets there: before that it
   * still reads 0, i.e. inside an opening that is already past. */
  const resumeAt = useRef(0);
  /** «Mai da solo»: the file played to its end and waits there. */
  const atEnd = useRef(false);
  const [switching, setSwitching] = useState(false);
  // La coda dei brani (audio/playerQueue.ts): «Casuale» e «Ripeti». Solo musica —
  // un podcast ha un episodio solo e non ha coda.
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('off');

  const engine = useRef<PlayerEngine | null>(null);
  const alive = useRef(true);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playBtn = useRef<View>(null);
  const skipBtn = useRef<View>(null);
  const bannerBtn = useRef<View>(null);
  const queueBtn = useRef<View>(null);
  // Set when «Coda» closes with Indietro: the focus goes back to its button
  // instead of the play/pause the overlay takes.
  const backToQueue = useRef(false);
  /** The row of «Impostazioni» whose page was left with Back. */
  const masterRow = useRef<Panel>(null);
  // The «Ripeti» mode, read where the state is not in scope: the engine's
  // 'ended' handler is registered once per start().
  const repeatRef = useRef(repeat);
  repeatRef.current = repeat;
  // A step in the songs' queue (+1 / −1); set below, once stepQueue exists.
  const stepQueueRef = useRef<(delta: number) => boolean>(() => false);
  // The same song from its start («Ripeti: brano», OK on the current row).
  const replaySongRef = useRef<() => void>(() => {});
  const reqRef = useRef(req);
  reqRef.current = req;
  // Per episode: the end-of-episode CW update ran (no more saves), the
  // auto-advance fired, and an episode switch is under way (the position
  // still belongs to the outgoing episode: no saves, no end logic).
  const progressCleared = useRef(false);
  const autoAdvanced = useRef(false);
  const transitioning = useRef(false);
  // An episode switch is under way, test-and-set: goToEpisode() fires start()
  // without awaiting it, so the `switching` state's finally() would drop the
  // guard while the new episode is still resolving and opening, and a second
  // ⏭ (the media session's, on Vega) would step from the request that is
  // already loading. Down again when the new one plays or a load failed.
  const switchingRef = useRef(false);
  // A Continue Watching resume's episode list is still loading: until it
  // lands, "is there a next episode?" has no answer.
  const navLoading = useRef(false);
  const prefetcher = useRef(new EpisodePrefetcher()).current;
  // Watchdog: when the position last moved, and how many nudges so far.
  const lastPos = useRef(-1);
  const lastProgressAt = useRef(0);
  const stallStrikes = useRef(0);
  // The stream the engine currently holds open: the engine outlives a failed
  // episode switch, so its position only belongs to the request it was opened
  // for (retryAt below).
  const engineStream = useRef('');
  // Kept to hand them to a rebuilt engine ("Riavvia").
  const surfaceHandle = useRef<string | null>(null);
  // The poll waiting for the engine: it stops with the screen, not on the
  // 60 s guard, so an open/back while the stream resolves leaks no timer.
  const pendingSurfaceStop = useRef<(() => void) | null>(null);
  const captionsHandle = useRef<string | null>(null);
  const errorGrace = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped by every start(): a call whose epoch is stale has been superseded
  // (two «Riavvia», a failover against the stall watchdog's reopen) and must
  // not leave the engine it already built behind — nothing else destroys it.
  const startEpoch = useRef(0);
  // Audio track remembered per series (audio_lang_pref.dart), and the live
  // node failover (live_failover.dart), rebuilt for each live request.
  // Forced subtitles follow the language being heard (forcedSubs.ts) until
  // the viewer picks subtitles; `heard` is the language last applied.
  const subsAuto = useRef({heard: '', user: false});
  const audioPref = useRef(
    new AudioLangPref(() => ({
      pluginId: reqRef.current.pluginId,
      seriesId: reqRef.current.parentId,
    })),
  ).current;
  const failover = useRef<LiveFailover | null>(null);
  // The language label was remembered for the stream playing now.
  const rememberedFor = useRef('');
  // Set below, once start() exists: moves a failing live to its next node.
  const failoverRef = useRef<() => boolean>(() => false);

  // Another device took the playback over: stop here and say where.
  const playingElsewhere = useCallback((other: string | null) => {
    if (other && alive.current) {
      engine.current?.pause();
      setPhase({
        kind: 'elsewhere',
        // Some servers already put «» around the name.
        message: `In riproduzione su «${other.replace(/^[«"\s]+|[»"\s]+$/g, '')}».`,
      });
    }
  }, []);

  const flushProgress = useCallback(async () => {
    const e = engine.current;
    if (!e || progressCleared.current || transitioning.current) {
      return;
    }
    try {
      playingElsewhere(await saveProgress(reqRef.current, e.position, e.duration));
    } catch {
      // A missed beat is retried by the next one.
    }
  }, [playingElsewhere]);

  const start = useCallback(
    async (r: PlayRequest, takeOver: boolean, pre?: ResolveResponse) => {
      const epoch = ++startEpoch.current;
      firstFrame.current = perf.start('play first frame');
      setPhase({kind: 'resolving', message: ''});
      setPanel(null);
      if (engineStream.current && engineStream.current !== r.streamId) {
        // Another language or source: the old one must not go on sounding
        // under the loading screen.
        engine.current?.pause();
      }
      audioPref.reset();
      subsAuto.current = {heard: '', user: false};
      if (r.isLive) {
        const ids = r.sources.map(x => x.id);
        if (!failover.current || failover.current.sources.join('\n') !== ids.join('\n')) {
          failover.current = new LiveFailover(ids, r.streamId);
        } else {
          failover.current.switchedTo(r.streamId);
        }
      } else {
        failover.current = null;
      }
      // Live: the live-sync owns the position, always at 1×.
      if (r.isLive && speedRef.current !== 1) {
        speedRef.current = 1;
        setSpeed(1);
        engine.current?.setRate(1);
      }
      resumeAt.current = r.isLive ? 0 : r.startAt;
      atEnd.current = false;
      lastProgressAt.current = Date.now();
      stallStrikes.current = 0;
      if (errorGrace.current) {
        clearTimeout(errorGrace.current);
      }
      try {
        const resolved = r.directUrl
          ? {
              resolvedUrl: r.directUrl,
              httpHeaders: {} as Record<string, string>,
              isLive: false,
              extra: {} as Record<string, string>,
            }
          : pre
          ? pre
          : await resolveWithRetry(r, {
              takeOver,
              isCancelled: () => !alive.current,
              onRetry: (n, of) =>
                alive.current &&
                setPhase({
                  kind: 'resolving',
                  message: `Nuovo tentativo ${n} di ${of}…`,
                }),
            });
        if (!alive.current || epoch !== startEpoch.current) {
          return;
        }
        setSkips(r.isLive ? [] : parseSkipTimes(resolved.extra?.skip_times));
        setSkipDismissed(null);
        setPhase({kind: 'opening'});
        if (!engine.current) {
          const e = new PlayerEngine();
          await e.init();
          if (!alive.current) {
            // A Back during init(): the cleanup ran while engine.current was
            // still null, so this engine is the only one it can destroy.
            e.destroy();
            return;
          }
          if (epoch !== startEpoch.current) {
            // Superseded during init() by another start(): engine.current was
            // null for the whole window, so this one is the only reference it
            // has, and no cleanup would ever reach it.
            e.destroy();
            return;
          }
          engine.current = e;
          // Through a ref: the handler outlives this render's callbacks.
          e.attachMediaControls(appState.getComponentInstance(), {
            play: () => mediaKeys.current.play(),
            pause: () => mediaKeys.current.pause(),
            toggle: () => mediaKeys.current.toggle(),
            seekBy: (d, sec) => mediaKeys.current.seekBy(d, sec),
            seekTo: sec => mediaKeys.current.seekTo(sec),
            next: () => mediaKeys.current.next(),
            previous: () => mediaKeys.current.previous(),
          });
          e.setRate(speedRef.current);
          e.setMuted(mutedRef.current);
          if (surfaceHandle.current) {
            e.setSurface(surfaceHandle.current);
          }
          if (captionsHandle.current) {
            e.setCaptions(captionsHandle.current);
          }
          e.on('timeupdate', () => {
            if (e.position !== lastPos.current) {
              lastPos.current = e.position;
              lastProgressAt.current = Date.now();
              failover.current?.playing();
            }
            setPosition(e.position);
            setDuration(e.duration);
          });
          e.on('loadedmetadata', () => {
            setDuration(e.duration);
            setVideoSize(e.videoSize);
          });
          e.on('resize', () => setVideoSize(e.videoSize));
          e.on('playing', () => {
            const cur = reqRef.current;
            if (rememberedFor.current !== cur.streamId) {
              rememberedFor.current = cur.streamId;
              sourceMemory.remember(cur.pluginId, cur.parentId, cur.sourceLabel);
            }
            transitioning.current = false;
            firstFrame.current?.();
            firstFrame.current = null;
            setBuffering(false);
            setPaused(false);
            setPhase(p => (p.kind === 'opening' ? {kind: 'playing'} : p));
          });
          e.on('pause', () => setPaused(true));
          e.on('waiting', () => setBuffering(true));
          e.on('tracks', () => {
            // Each getter once: the engine rebuilds the lists on every call, so
            // handing the fresh copies to the setters re-rendered the whole
            // screen (and the remote) on every quality switch, where nothing on
            // screen had changed. setAudio/… below keep the old identity when
            // the content is the same, so 'tracks' with identical tracks costs
            // no render at all.
            // Read again after each choice made here: selecting fires 'tracks'
            // inside this one, which then put the list from before back, and
            // the menu ticked "Disattivati" with the forced ones on.
            let aud = e.audioTracks();
            const want = audioPref.pick(aud);
            // Only when it isn't on already: 'tracks' also fires on every
            // quality switch, and Shaka's selectAudioTrack re-picks the
            // variant, which right after load dropped 1080p to 720p.
            if (want && !want.active) {
              e.selectAudio(want.id);
              aud = e.audioTracks();
            }
            const subs = subsAuto.current;
            let tt = e.textTracks();
            const heard = heardLanguage(aud, reqRef.current.sourceLabel);
            if (!subs.user && tt.length && heard && heard !== subs.heard) {
              subs.heard = heard;
              const on = tt.find(t => t.active);
              // Only over nothing or another forced track: never over
              // subtitles that are on for a reason.
              if (!on || isForced(on)) {
                const forced = forcedTrackFor(tt, heard);
                if (forced && !forced.active) {
                  e.selectText(forced.id);
                  tt = e.textTracks();
                } else if (!forced && on) {
                  e.selectText(null);
                  tt = e.textTracks();
                }
              }
            }
            const vid = e.videoTracks();
            const size = e.videoSize;
            setAudio(c => (sameTracks(c, aud) ? c : aud));
            setText(c => (sameTracks(c, tt) ? c : tt));
            setVideo(c => (sameTracks(c, vid) ? c : vid));
            setVideoSize(c => (c.w === size.w && c.h === size.h ? c : size));
          });
          e.on('error', () => {
            const message = e.lastError || 'Errore di riproduzione.';
            // profile_lease_conflict.dart: the proxy's 409 never recovers.
            if (/HTTP 409\b/.test(message)) {
              flushProgress();
              e.pause();
              setPhase({
                kind: 'elsewhere',
                message: 'Riproduzione spostata su un altro dispositivo.',
              });
              return;
            }
            const firedAt = Date.now();
            if (errorGrace.current) {
              clearTimeout(errorGrace.current);
            }
            errorGrace.current = setTimeout(() => {
              // A paused picture cannot make progress, and the stall watchdog
              // below counts paused time as progress: without the paused check
              // its tick inside the grace window would always hide the error,
              // leaving the screen with nothing to press.
              if (alive.current && engine.current === e && (e.paused || lastProgressAt.current <= firedAt)) {
                if (!failoverRef.current()) {
                  setPhase({kind: 'error', message});
                }
              }
            }, ERROR_GRACE_MS);
          });
          e.on('ended', () => {
            if (isSong(reqRef.current)) {
              // Un brano: «Ripeti: brano» lo ricomincia, altrimenti si passa
              // al brano dopo nella coda (mischiata o no), e a coda finita
              // senza «Ripeti» si esce come con un film.
              if (repeatRef.current === 'track') {
                replaySongRef.current();
                return;
              }
              if (autoAdvanced.current) {
                return;
              }
              autoAdvanced.current = true;
              if (stepQueueRef.current(1)) {
                return;
              }
              autoAdvanced.current = false;
              if (repeatRef.current === 'queue') {
                // A queue of one song: repeating it is the same song again.
                replaySongRef.current();
                return;
              }
              flushProgress();
              onExit();
              return;
            }
            if (hasNextEpisode(reqRef.current.nav)) {
              if (nextSecRef.current === NEXT_NEVER) {
                // «Mai da solo»: the last picture stays, with the button to go
                // on, back if it had been closed. Paused, or the watchdog
                // would take the still picture for a stall and restart it.
                flushProgress();
                atEnd.current = true;
                e.pause();
                setPaused(true);
                setBannerDismissed(false);
                // Also from the bar: paused, the controls stay up.
                focusSoon(() => bannerBtn.current);
                return;
              }
              if (!autoAdvanced.current) {
                autoAdvanced.current = true;
                goToEpisodeRef.current(1);
              }
              return;
            }
            flushProgress();
            onExit();
          });
        }
        await engine.current.open(resolved.resolvedUrl, {
          startAt: r.isLive ? 0 : r.startAt,
          headers: resolved.httpHeaders,
          isLive: r.isLive || resolved.isLive,
        });
        // The cleanup may have destroyed the engine while open() was in flight.
        if (!alive.current) {
          return;
        }
        engineStream.current = r.streamId;
        engine.current.play();
        if (!r.isLive && !progressCleared.current) {
          markStarted(r, engine.current.duration)
            .then(playingElsewhere)
            .catch(() => {});
        }
      } catch (err) {
        if (!alive.current) {
          return;
        }
        const f = classifyResolveError(err);
        if (f.kind === 'elsewhere') {
          setPhase({kind: 'elsewhere', message: f.message});
        } else if (failoverRef.current()) {
          // Moved on to the event's next node.
        } else {
          setPhase({
            kind: 'error',
            message: engine.current?.lastError || f.message || 'Stream non disponibile.',
          });
        }
      }
    },
    [flushProgress, onExit, audioPref, playingElsewhere, appState],
  );

  failoverRef.current = () => {
    const cur = reqRef.current;
    const nextId = cur.isLive ? failover.current?.next() : null;
    const src = nextId ? cur.sources.find(x => x.id === nextId) : undefined;
    if (!src || !alive.current) {
      return false;
    }
    const next = {...cur, streamId: src.id, sourceLabel: src.label, startAt: 0};
    setReq(next);
    start(next, false);
    return true;
  };

  // Where «Riprova» / «Guarda qui» pick up: the engine's own position, but
  // only while the engine still holds this request's stream. After a switch
  // whose load failed the engine is the outgoing episode's, and resuming that
  // one's position in the new episode would start it in the middle.
  const retryAt = () => {
    const e = engine.current;
    if (!e || engineStream.current !== reqRef.current.streamId) {
      return reqRef.current.startAt;
    }
    return e.position || reqRef.current.startAt;
  };

  // Previous (-1) / next (+1) episode, across season boundaries, on the
  // source with the label playing now. `wanted` jumps straight to that song
  // of the queue (see audio/playerQueue.ts) instead of stepping by one.
  const goToEpisode = useCallback(
    async (delta: number, wanted?: number) => {
      const cur = reqRef.current;
      if (switchingRef.current || !cur.nav) {
        return;
      }
      switchingRef.current = true;
      setSwitching(true);
      try {
        const nav = await stepEpisode(cur.pluginId, cur.nav, wanted ?? cur.nav.index + delta);
        if (!nav || !alive.current) {
          switchingRef.current = false;
          return;
        }
        const pre = prefetcher.take(nav.episodes[nav.index].id);
        let next: PlayRequest;
        try {
          next = await requestForEpisode(cur, nav, pre?.sources);
        } catch (err) {
          if (err instanceof NoSourceError && onOpenEpisode) {
            // Its page says why and still offers what there is (download).
            await flushProgress();
            const ep = nav.episodes[nav.index];
            onOpenEpisode({
              pluginId: cur.pluginId,
              mediaId: ep.id,
              mediaType: 'episode',
              isDir: false,
              title: ep.title,
              view: 'episode',
              showTitle: cur.showTitle,
              nav,
              sourceLabel: cur.sourceLabel,
            });
            switchingRef.current = false;
            return;
          }
          throw err;
        }
        if (!alive.current) {
          return;
        }
        // Final save for the outgoing episode while its position is still
        // the engine's, then no more saves until the new one plays.
        await flushProgress();
        transitioning.current = true;
        progressCleared.current = false;
        autoAdvanced.current = false;
        engine.current?.pause();
        setPosition(0);
        setDuration(0);
        setBannerDismissed(false);
        setSkips([]);
        autoSkip.current.reset();
        setReq(next);
        start(next, false, pre && pre.streamId === next.streamId ? pre.resolved : undefined);
      } catch (err) {
        if (alive.current) {
          // Nothing moved: drop the latch the caller raised, or the next end
          // of this episode would advance nothing (auto-advance is dead for
          // the whole session after one failed switch).
          autoAdvanced.current = false;
          switchingRef.current = false;
          const msg = err instanceof Error ? err.message : String(err);
          setPhase({
            kind: 'error',
            message: `Impossibile cambiare episodio: ${msg}`,
          });
        }
      } finally {
        if (alive.current) {
          setSwitching(false);
        }
      }
    },
    [flushProgress, start, prefetcher, onOpenEpisode],
  );
  const goToEpisodeRef = useRef(goToEpisode);
  goToEpisodeRef.current = goToEpisode;

  // The songs in play order: «Casuale» mixes the ones still to come (the ones
  // played, and the one playing, keep their place), «Ripeti» decides what
  // happens at the ends. Mixed once, when «Casuale» goes on or the list
  // changes: mixing again at every song would skip the ones passed over.
  const mixed = useRef<{list: string; shuffle: boolean; order: number[]} | null>(null);
  const playOrder = useMemo(() => {
    if (!req.nav || !isSong(req)) {
      return [];
    }
    const list = req.nav.episodes.map(e => e.id).join('\n');
    if (mixed.current?.list !== list || mixed.current.shuffle !== shuffle) {
      mixed.current = {list, shuffle, order: queueOrder(req.nav.episodes.length, req.nav.index, shuffle)};
    }
    return mixed.current.order;
  }, [req, shuffle]);

  // A step in the songs' queue, «Casuale» and «Ripeti» followed. True when
  // there was a song to go to (false: nothing moved, e.g. the last one with
  // «Ripeti: no»).
  const stepQueue = useCallback(
    (delta: number) => {
      const cur = reqRef.current;
      if (!cur.nav || !isSong(cur)) {
        return false;
      }
      const wanted = queueStep(playOrder, cur.nav.index, delta, repeat);
      if (wanted === null) {
        return false;
      }
      goToEpisodeRef.current(delta, wanted);
      return true;
    },
    [playOrder, repeat],
  );
  stepQueueRef.current = stepQueue;

  // The switch's guard goes down when the screen is no longer loading: the
  // new episode plays, or a load failed (start() reports that through the
  // phase, and its own catch never reaches goToEpisode's).
  useEffect(() => {
    if (phase.kind === 'playing' || phase.kind === 'error' || phase.kind === 'elsewhere') {
      switchingRef.current = false;
    }
  }, [phase.kind]);

  // A playback that stopped has nothing left to set: the panel, the info and
  // the "still watching" prompt go with it. Left open they stay mounted under
  // the error dialog, and the panel's focus guide keeps trapping the D-pad —
  // OK would act on a row the dialog covers instead of reaching «Riprova».
  useEffect(() => {
    if (phase.kind === 'error' || phase.kind === 'elsewhere') {
      setPanel(null);
      setInfo(null);
      setAsking(false);
    }
  }, [phase.kind]);

  // A film resumed from Continue Watching: its row only has the stream id, and
  // plugins that take it for the title's give the other sources back.
  const loadSources = async (r: PlayRequest) => {
    if (r.isLive || r.parentId || r.sources.length || isSong(r) || isAudioPlugin(r.pluginId)) {
      return;
    }
    const sources = await mycelium.getStreams(r.pluginId, r.streamId);
    const now = sources.find(s => s.id === r.streamId);
    if (now && alive.current) {
      setReq(cur => (cur.streamId === r.streamId ? {...cur, sources, sourceLabel: cur.sourceLabel || now.label} : cur));
    }
  };

  useEffect(() => {
    alive.current = true;
    // A phone's "Guarda su TV" takes the profile's playback straight away.
    start(request, !!request.takeOver);
    // A Continue Watching resume carries no episode list: place it in its
    // season so previous/next and the countdown work too.
    // Not for a downloaded file: the next one would stream from the server.
    if (!request.nav && !request.directUrl) {
      navLoading.current = true;
      loadEpisodeNav(request)
        .then(r => {
          if (r && alive.current) {
            setReq(cur =>
              cur.streamId === request.streamId
                ? {
                    ...cur,
                    nav: r.nav,
                    sourceLabel: cur.sourceLabel || r.sourceLabel,
                    sources: cur.sources.length ? cur.sources : r.sources,
                  }
                : cur,
            );
          } else if (!r) {
            return loadSources(request);
          }
        })
        .catch(() => {})
        .finally(() => {
          navLoading.current = false;
        });
    }
    return () => {
      alive.current = false;
      pendingSurfaceStop.current?.();
      pendingSurfaceStop.current = null;
      if (errorGrace.current) {
        clearTimeout(errorGrace.current);
      }
      const e = engine.current;
      engine.current = null;
      let saved: Promise<unknown> = Promise.resolve();
      if (e) {
        if (!progressCleared.current && !transitioning.current) {
          saved = saveProgress(reqRef.current, e.position, e.duration).catch(() => {});
        }
        e.destroy();
      }
      // After the final save, never alongside it: a progress write claims the
      // profile's playback, so one landing after the release held it again
      // for 90 s ("in riproduzione su un altro dispositivo" on the next
      // device, a phone's "Guarda qui" included).
      saved.finally(() => mycelium.releasePlayback().catch(() => {}));
    };
    // The request only changes through start() itself (source switch).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subtitle text follows the position (cues are timed to the stream).
  useEffect(() => {
    if (phase.kind !== 'playing') {
      return;
    }
    const t = setInterval(() => {
      const e = engine.current;
      const next = e ? e.cues.textAt(e.position) : '';
      setSubText(cur => (cur === next ? cur : next));
    }, 200);
    return () => clearInterval(t);
  }, [phase.kind]);

  // Heartbeat while playing, plus one on every pause.
  useEffect(() => {
    if (phase.kind !== 'playing' || paused) {
      if (paused) {
        flushProgress();
      }
      return;
    }
    const t = setInterval(flushProgress, HEARTBEAT_MS);
    return () => clearInterval(t);
  }, [phase.kind, paused, flushProgress]);

  // End of an episode: Continue Watching rolls forward to the next episode
  // of this season at 90% (so the series stays in the row, "up next"). At
  // 95% with nothing more in this season, an episode moves the row to the
  // next season's first episode, or removes it when the series is over
  // (cwAdvance); a movie's row goes. Offline, all of it is queued.
  useEffect(() => {
    if (
      req.isLive ||
      song ||
      phase.kind !== 'playing' ||
      transitioning.current ||
      progressCleared.current ||
      navLoading.current ||
      duration <= 0
    ) {
      return;
    }
    const frac = position / duration;
    const next = sameSeasonNext(req.nav);
    if (next && frac >= CW_ROLL_FORWARD) {
      progressCleared.current = true;
      const r = req;
      const nav = r.nav!;
      // The episode prefetched past 80% already carries its stream id: asking
      // GetStreams again here would look the same episode up a second time.
      Promise.resolve()
        .then(() => prefetcher.peek(next.id)?.streamId ?? streamIdForNext(r.pluginId, next, r.sourceLabel))
        .then(mediaId =>
          updateProgress({
            pluginId: r.pluginId,
            mediaId,
            parentId: r.parentId,
            // totalDuration 0 on purpose: the card's bar reads empty.
            currentPosition: ROLL_FORWARD_START_SEC,
            totalDuration: 0,
            navigationContext: r.showTitle,
            title: episodeTitle(next, r.showTitle),
            poster: next.thumb || nav.seriesPoster || r.poster,
            rating: r.rating,
            genres: r.genres,
            plot: r.plot,
            year: r.year,
            seasonNumber: next.seasonNumber || r.seasonNumber,
            episodeNumber: next.episodeNumber,
          }),
        )
        // The old row goes only once the new one exists: a refusal that is not
        // "server unreachable" (a 5xx, a token expired mid-session) rethrows,
        // and dropping the row then would take the series out of «Continua»
        // for good — progressCleared stops every later save.
        .then(() => deleteProgress(r.pluginId, r.streamId))
        .catch(() => {});
    } else if (!next && frac >= CW_DROP) {
      progressCleared.current = true;
      // A podcast episode heard to the end just goes: the next one is a choice.
      if (!listen && isEpisodeOfSeries(req.parentId, req.streamId)) {
        advanceContinueWatching({
          pluginId: req.pluginId,
          seriesId: req.parentId,
          currentCwId: req.streamId,
          currentTitle: req.title,
          seasonNumber: req.seasonNumber,
          episodeNumber: req.episodeNumber,
          knownSeasonIds: req.nav?.seasonIds ?? [],
          sourceLabel: req.sourceLabel,
          showTitle: req.showTitle,
          seriesPoster: req.nav?.seriesPoster ?? '',
          fallbackPoster: req.poster,
          rating: req.rating,
          genres: req.genres,
          plot: req.plot,
          year: req.year,
        }).catch(() => {});
      } else {
        deleteProgress(req.pluginId, req.streamId);
      }
    }
  }, [position, duration, phase.kind, req, prefetcher, listen, song]);

  // "Ascoltati di recente" in the music home.
  useEffect(() => {
    if (song && phase.kind === 'playing') {
      const r = reqRef.current;
      const e = r.nav?.episodes[r.nav.index];
      if (e) {
        recentSongs.add(r.pluginId, {id: e.id, title: r.title, artist: r.artist ?? '', cover: r.poster});
      }
    }
  }, [song, phase.kind, req.streamId]);

  // Resolve the next episode of the season in the background past 80%.
  useEffect(() => {
    if (!req.isLive && phase.kind === 'playing' && !transitioning.current && !req.directUrl) {
      const at = song && req.nav ? queueStep(playOrder, req.nav.index, 1, repeat) : null;
      const upNext = song ? (at === null ? undefined : req.nav?.episodes[at]) : sameSeasonNext(req.nav);
      prefetcher.maybeStart(req.pluginId, position, duration, upNext, req.sourceLabel);
    }
  }, [position, duration, phase.kind, req, prefetcher, song, playOrder, repeat]);
  useEffect(() => () => prefetcher.clear(), [prefetcher]);

  // Rebuilds the player from scratch at the current point: the "Riavvia"
  // button, for a picture that froze while everything else looks fine
  // (_restartPlayerInPlace).
  const restartPlayer = useCallback(async () => {
    const old = engine.current;
    const r = reqRef.current;
    const at = !r.isLive && old ? old.position : r.startAt;
    engine.current = null;
    if (old) {
      if (surfaceHandle.current) {
        old.clearSurface(surfaceHandle.current);
      }
      await old.destroy();
    }
    if (alive.current) {
      start({...r, startAt: at}, false);
    }
  }, [start]);

  // Stall watchdog: a stream whose position stopped moving while it should
  // play. Frozen but not buffering: first a pause/play nudge, then reopen;
  // stuck buffering: reopen straight away (at the same point for VOD).
  useEffect(() => {
    if (phase.kind !== 'playing') {
      return;
    }
    const t = setInterval(() => {
      const e = engine.current;
      if (!e || e.paused || transitioning.current || !alive.current) {
        // Time spent paused isn't a stall: counted, a resume after 15 s of
        // pause looked frozen and got the pause/play nudge (the sound
        // dropped for a moment on AVPlay).
        lastProgressAt.current = Date.now();
        return;
      }
      const limits = reqRef.current.isLive ? STALL_LIVE_MS : STALL_VOD_MS;
      const stalledFor = Date.now() - lastProgressAt.current;
      if (stalledFor < (buffering ? limits.buffering : limits.frozen)) {
        return;
      }
      const reopen = () => {
        const r = reqRef.current;
        start({...r, startAt: r.isLive ? 0 : Math.max(0, lastPos.current)}, false);
      };
      if (buffering) {
        stallStrikes.current = 0;
        reopen();
      } else if (++stallStrikes.current <= 1) {
        e.pause();
        e.play();
      } else {
        stallStrikes.current = 0;
        reopen();
      }
      // A full interval for the recovery to show progress.
      lastProgressAt.current = Date.now();
    }, STALL_CHECK_MS);
    return () => clearInterval(t);
  }, [phase.kind, buffering, start]);

  const bumpOverlay = useCallback(() => {
    setOverlay(true);
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
    }
    hideTimer.current = setTimeout(() => {
      if (engine.current && !engine.current.paused) {
        setOverlay(false);
      }
    }, HIDE_AFTER_MS);
  }, []);

  // The song from its start: «Ripeti: brano», and OK on the row playing now.
  const replaySong = useCallback(() => {
    autoAdvanced.current = false;
    progressCleared.current = false;
    setPosition(0);
    engine.current?.seek(0);
    engine.current?.play();
    bumpOverlay();
  }, [bumpOverlay]);
  replaySongRef.current = replaySong;

  // OK on a song of the «Coda» panel: the one playing restarts, another one
  // takes the player.
  const playFromQueue = useCallback(
    (index: number) => {
      setPanel(null);
      bumpOverlay();
      if (reqRef.current.nav?.index === index) {
        replaySongRef.current();
        return;
      }
      goToEpisodeRef.current(0, index);
    },
    [bumpOverlay],
  );

  useEffect(() => {
    bumpOverlay();
    return () => {
      if (hideTimer.current) {
        clearTimeout(hideTimer.current);
      }
    };
  }, [bumpOverlay]);

  // Showing the overlay puts focus on play/pause — or, coming back from the
  // «Coda» panel, on its button.
  useEffect(() => {
    if (overlay && !panel && phase.kind === 'playing') {
      const back = backToQueue.current;
      backToQueue.current = false;
      return focusSoon(() => (back ? queueBtn.current : playBtn.current));
    }
  }, [overlay, panel, phase.kind]);

  // A live can't be paused: the sound can at least go off. Kept across a
  // "Riavvia" (a new engine) through the ref.
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const toggleMute = useCallback(() => {
    mutedRef.current = !mutedRef.current;
    engine.current?.setMuted(mutedRef.current);
    setMuted(mutedRef.current);
  }, []);

  const togglePlay = useCallback(() => {
    const e = engine.current;
    if (!e) {
      return;
    }
    if (e.paused && atEnd.current && e.duration - e.position <= AT_END_SEC) {
      // Play on a finished file would start it over: the user wants to go on.
      goToEpisode(1);
      return;
    }
    if (e.paused) {
      e.play();
    } else if (!reqRef.current.isLive) {
      // A live can't be paused: it would only fall behind the event (and
      // out of the server's window). OK / play-pause just show the controls.
      e.pause();
    }
    bumpOverlay();
  }, [bumpOverlay, goToEpisode]);

  const seekBy = useCallback(
    (delta: number) => {
      const e = engine.current;
      if (!e || req.isLive) {
        return;
      }
      e.seek(e.position + delta);
      bumpOverlay();
    },
    [req.isLive, bumpOverlay],
  );

  // The remote's media keys (engine.attachMediaControls): ⏯ like OK,
  // ⏪/⏩ like ←/→ (10 s a press, or what the system asks), ⏮/⏭ the
  // previous/next episode.
  const mediaKeys = useRef<MediaKeyActions>(null as unknown as MediaKeyActions);
  mediaKeys.current = {
    play: () => {
      if (engine.current?.paused) {
        togglePlay();
      } else {
        bumpOverlay();
      }
    },
    pause: () => {
      if (engine.current && !engine.current.paused) {
        togglePlay();
      } else {
        bumpOverlay();
      }
    },
    // ⏯ on a live, which can't pause, turns the sound off and on.
    toggle: () => (reqRef.current.isLive ? toggleMute() : togglePlay()),
    seekBy: (dir, sec) => seekBy(dir * (sec && sec > 0 ? sec : SEEK_STEP)),
    seekTo: sec => {
      const e = engine.current;
      if (e && !req.isLive) {
        e.seek(Math.max(0, sec));
        bumpOverlay();
      }
    },
    // Only from a playing episode: on Vega these keys come from the media
    // session, and a press while the screen is resolving/opening would start a
    // second load on top of the one running (the switch's own guard is below).
    next: () => {
      if (phase.kind !== 'playing') {
        return;
      }
      // Un brano: il passo segue la coda («Casuale», «Ripeti»).
      if (isSong(reqRef.current)) {
        stepQueueRef.current(1);
        return;
      }
      if (hasNextEpisode(reqRef.current.nav)) {
        goToEpisode(1);
      }
    },
    previous: () => {
      if (phase.kind !== 'playing') {
        return;
      }
      if (isSong(reqRef.current)) {
        stepQueueRef.current(-1);
        return;
      }
      if (hasPrevEpisode(reqRef.current.nav)) {
        goToEpisode(-1);
      }
    },
  };

  // Remote control from a phone (core/remote.ts): the state it shows and its
  // commands, through the same actions as the remote's media keys. Read
  // through a ref, so the receiver always gets this render's values.
  const remote = useRef<RemotePlayerControl>(null as unknown as RemotePlayerControl);
  remote.current = {
    state: () => {
      const e = engine.current;
      const r = reqRef.current;
      const kind =
        phase.kind === 'error' || phase.kind === 'elsewhere'
          ? RemotePlayerState_Phase.ERROR
          : phase.kind !== 'playing' || switching
          ? RemotePlayerState_Phase.LOADING
          : buffering
          ? RemotePlayerState_Phase.BUFFERING
          : paused
          ? RemotePlayerState_Phase.PAUSED
          : RemotePlayerState_Phase.PLAYING;
      return {
        phase: kind,
        pluginId: r.pluginId,
        mediaId: r.streamId,
        parentId: r.parentId,
        title: r.title,
        showTitle: r.showTitle,
        poster: r.poster,
        // The phone's landscape image: this episode's still, else the
        // title's backdrop ("" = none: the phone uses the poster).
        backdrop: r.nav?.episodes[r.nav.index]?.thumb || r.backdrop || '',
        seasonNumber: r.seasonNumber,
        episodeNumber: r.episodeNumber,
        episodeNumbering: numberingOf(r.pluginId, r.parentId),
        position: e?.position ?? 0,
        duration: r.isLive ? 0 : e?.duration ?? 0,
        live: r.isLive,
        muted: mutedRef.current,
        audio: audio.map(t => ({id: t.id, label: t.label, language: t.language})),
        subtitles: text.map(t => ({id: t.id, label: t.label, language: t.language})),
        audioId: audio.find(t => t.active)?.id ?? '',
        subtitleId: text.find(t => t.active)?.id ?? '',
        // Un brano: il telefono segue la sua coda, non la lista dell'album.
        hasNext: song ? queueStep(playOrder, r.nav?.index ?? -1, 1, repeat) !== null : hasNextEpisode(r.nav),
        hasPrev: song ? queueStep(playOrder, r.nav?.index ?? -1, -1, repeat) !== null : hasPrevEpisode(r.nav),
        error: phase.kind === 'error' || phase.kind === 'elsewhere' ? phase.message : '',
        // The skip prompt as the screen shows it (see the skip PromptButton).
        skipLabel: showSkip && skip ? (outroToNext ? 'Prossimo episodio' : SKIP_LABELS[skip.type]) : '',
      };
    },
    handle: c => {
      const keys = mediaKeys.current;
      const e = engine.current;
      if (c.action !== undefined) {
        switch (c.action) {
          case RemoteAction.REMOTE_PLAY:
            return keys.play();
          case RemoteAction.REMOTE_PAUSE:
            return keys.pause();
          case RemoteAction.REMOTE_TOGGLE:
            return keys.toggle();
          case RemoteAction.REMOTE_NEXT:
            return keys.next();
          case RemoteAction.REMOTE_PREVIOUS:
            return keys.previous();
          case RemoteAction.REMOTE_MUTE:
            return mutedRef.current ? undefined : toggleMute();
          case RemoteAction.REMOTE_UNMUTE:
            return mutedRef.current ? toggleMute() : undefined;
          case RemoteAction.REMOTE_STOP:
            return onExit();
          case RemoteAction.REMOTE_SKIP:
            if (showSkip && skip) {
              takeSkip(skip);
            }
            return;
        }
        return;
      }
      if (c.seekTo !== undefined) {
        return keys.seekTo(c.seekTo);
      }
      if (c.seekBy !== undefined) {
        return keys.seekBy(c.seekBy < 0 ? -1 : 1, Math.abs(c.seekBy));
      }
      if (c.audioId !== undefined && e) {
        e.selectAudio(c.audioId);
        const tracks = e.audioTracks();
        // A pick from the phone is the user's too: remembered like the TV
        // panel's, or the next episode goes back to the old language.
        const picked = tracks.find(t => t.id === c.audioId);
        if (picked) {
          audioPref.remember(picked.label);
        }
        setAudio(tracks);
        return;
      }
      if (c.subtitleId !== undefined && e) {
        subsAuto.current.user = true;
        e.selectText(c.subtitleId || null);
        setText(e.textTracks());
      }
    },
  };
  useEffect(() => {
    const c: RemotePlayerControl = {state: () => remote.current.state(), handle: cmd => remote.current.handle(cmd)};
    attachRemotePlayer(c);
    return () => detachRemotePlayer(c);
  }, []);
  // What a phone shows changed (not every position tick).
  useEffect(() => {
    remoteChanged();
  }, [phase.kind, paused, buffering, switching, muted, req.streamId, audio, text]);

  // Skip button: the interval under the playhead, unless dismissed. On the
  // ending, with an episode after this one, it jumps there instead.
  const skip = phase.kind === 'playing' && !req.isLive && !switching ? activeSkip(skips, position) : null;
  const showSkipButton = !!skip && skip !== skipDismissed;
  // Un brano: ⏮/⏭ e la fine seguono la coda («Casuale», «Ripeti»).
  const nowPlaying = req.nav?.index ?? -1;
  const hasNext = song ? queueStep(playOrder, nowPlaying, 1, repeat) !== null : hasNextEpisode(req.nav);
  const hasPrev = song ? queueStep(playOrder, nowPlaying, -1, repeat) !== null : hasPrevEpisode(req.nav);
  const outroToNext = showSkipButton && skip.type === 'ed' && hasNext;
  const endLogic =
    phase.kind === 'playing' && !req.isLive && hasNext && !switching && duration > MIN_DURATION_FOR_END_LOGIC_SEC;
  const tick = endLogic ? nextEpisodeTick(position, duration, skips, bannerDismissed || song, nextSec) : null;
  const bannerSecs = tick?.bannerSecs ?? null;
  const showBanner = (bannerSecs !== null || !!tick?.manual) && !asking;
  // The countdown already offers "Vai subito": no second button on the ending.
  const skippingNow =
    showSkipButton && !listen && !paused && !buffering && autoSkip.current.skipsAtOnce(skip, autoplay.skipIntroSec);
  const showSkip = showSkipButton && !asking && !(outroToNext && showBanner) && !skippingNow;
  // The phone's "Salta sigla" follows the prompt on screen.
  useEffect(() => {
    remoteChanged();
  }, [showSkip]);
  const nextEp = req.nav && hasNext ? req.nav.episodes[req.nav.index + 1] : undefined;

  /** The seek bar has the focus: ←/→ move along it, with the controls up. */
  const onBar = useRef(false);
  /** The seek bar: ↓ from the prompts goes back to it. */
  const barRef = useRef<View>(null);
  /** One of the prompts' buttons has the focus. */
  const onPrompt = useRef(false);
  const promptFocus = (on: boolean) => {
    onPrompt.current = on;
    if (on && overlay) {
      bumpOverlay();
    }
  };
  // The prompt holding focus while the overlay is hidden.
  const promptKey = showBanner ? 'banner' : showSkip ? `skip:${skip.type}:${skip.start}` : '';

  useEffect(() => {
    // Not from the bar: ←/→ moving into the opening would lose the next presses
    // to the button. It gets the focus when the controls go away.
    if (promptKey && !panel && !(overlay && onBar.current)) {
      return focusSoon(() => (promptKey === 'banner' ? bannerBtn.current : skipBtn.current));
    }
    if (!promptKey && onPrompt.current) {
      onPrompt.current = false;
      if (overlay && !panel) {
        // It went with the focus on it, the controls still up.
        return focusSoon(() => playBtn.current);
      }
    }
    // Only a new prompt (or the overlay going away) moves focus here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptKey]);
  useEffect(() => {
    if (promptKey && !overlay && !panel) {
      return focusSoon(() => (promptKey === 'banner' ? bannerBtn.current : skipBtn.current));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlay, panel]);

  // The ending's countdown ran out, or the end of a stream whose 'ended'
  // never comes: advance.
  const advance = !!tick?.advance;
  useEffect(() => {
    if (advance && !transitioning.current && !autoAdvanced.current) {
      autoAdvanced.current = true;
      if (song) {
        // «Ripeti: brano» ricomincia lo stesso brano; altrimenti si passa al
        // brano dopo nella coda.
        if (repeat === 'track') {
          autoAdvanced.current = false;
          replaySongRef.current();
          return;
        }
        stepQueueRef.current(1);
        return;
      }
      if (stillWatching.current.shouldAsk) {
        engine.current?.pause();
        setAsking(true);
      } else {
        stillWatching.current.noteAutoAdvance();
        goToEpisode(1);
      }
    }
  }, [advance, goToEpisode, song, repeat]);

  // Held ←/→ with the overlay hidden: preview the target, seek on release.
  // A held ←/→: where it will land (`target`, shown as the preview), how
  // many steps so far, and when the last one came. Committed on the key's
  // release — or HELD_COMMIT_MS after the last step, as the release can be
  // lost (a key-up swallowed while a skip prompt took the focus, or on
  // HDMI-CEC): a stale target left behind made the next press start from it,
  // already at the long step — "Salta sigla" then landed far past the
  // opening.
  const held = useRef({dir: 0, count: 0, target: 0, at: 0});
  const heldCommit = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearHeld = () => {
    if (heldCommit.current) {
      clearTimeout(heldCommit.current);
      heldCommit.current = null;
    }
    held.current = {dir: 0, count: 0, target: 0, at: 0};
    setPreview(null);
  };
  useEffect(
    () => () => {
      if (heldCommit.current) {
        clearTimeout(heldCommit.current);
      }
    },
    [],
  );
  /** The skip button's OK, here or on the phone. */
  const takeSkip = (s: SkipInterval) => {
    clearHeld();
    autoSkip.current.settle(s);
    setSkipLeft(null);
    setSkipDismissed(s);
    if (outroToNext) {
      goToEpisode(1);
    } else {
      engine.current?.seek(s.end);
    }
  };
  // The count towards the automatic skip, a step per position while the video
  // plays. Before paint: «Subito» must not show the button for a moment.
  useLayoutEffect(() => {
    if (resumeAt.current > 0 && position >= resumeAt.current - RESUME_SLACK_SEC) {
      resumeAt.current = 0;
    }
    if (phase.kind !== 'playing' || req.isLive || listen || switching) {
      setSkipLeft(null);
      return;
    }
    // Paused, loading, or a held ←/→ still choosing where to go: the count waits.
    if (paused || buffering || asking || transitioning.current || resumeAt.current > 0 || held.current.dir) {
      return;
    }
    const t = autoSkip.current.tick(position, showSkipButton ? skip : null, autoplay.skipIntroSec);
    setSkipLeft(t.left);
    if (t.seekTo !== undefined) {
      engine.current?.seek(t.seekTo);
      setPosition(t.seekTo);
    }
  }, [
    position,
    phase.kind,
    paused,
    buffering,
    asking,
    switching,
    skip,
    showSkipButton,
    autoplay.skipIntroSec,
    req.isLive,
    listen,
  ]);
  const cancelSkipRef = useRef<() => boolean>(() => false);
  cancelSkipRef.current = () => {
    if (skipLeft === null || !showSkip || !skip) {
      return false;
    }
    autoSkip.current.settle(skip);
    setSkipLeft(null);
    return true;
  };
  const commitHeld = () => {
    const h = held.current;
    if (h.dir) {
      engine.current?.seek(h.target);
    }
    clearHeld();
  };
  // The keys of this render, kept in a ref: Kepler re-registers the hardware
  // listener whenever the callback's identity changes, and this screen re-renders
  // on every timeupdate (~4 a second) — an inline arrow here would remove and
  // re-add the native listener four times a second.
  const keyHandler = useRef<(evt: {eventType: string; eventKeyAction?: number}) => void>(() => {});
  keyHandler.current = evt => {
    // A phone's access request is on screen (components/RemoteAccessDialog):
    // its buttons take the keys, ←/→ must not seek under it.
    if (remoteAccessAsking()) {
      return;
    }
    if (evt.eventKeyAction !== 1) {
      stillWatching.current.noteInput();
    }
    // The prompt's own buttons take the keys.
    if (asking) {
      return;
    }
    // The remote's Info (or Menu) key opens the info panel; the panel
    // handles its own keys while open.
    const key = evt.eventType.toLowerCase();
    if (!info && !panel && phase.kind === 'playing' && evt.eventKeyAction !== 1 && (key === 'info' || key === 'menu')) {
      openInfo();
      return;
    }
    // Back has its own handler (hardwareBackPress below). Seen here first, it
    // brought the controls up, and that handler then only hid them again:
    // Back never left the player.
    if (phase.kind !== 'playing' || panel || info || evt.eventType === 'back') {
      return;
    }
    // ⏪/⏩ seek like ←/→, with the controls up too. Tizen only: there
    // nothing else handles them (they only brought the controls up); on
    // Vega the media controls' seekBy does.
    const media = evt.eventType.toLowerCase();
    const seekKey = Platform.OS === 'web' && (media === 'fastforward' || media === 'rewind');
    const isSeek = seekKey || evt.eventType === 'left' || evt.eventType === 'right';
    // ⏯ toggles with the controls up too: it only kept them up, so a
    // second ⏯ after a pause didn't resume.
    if (media === 'playpause' || media === 'play' || media === 'pause') {
      if (evt.eventKeyAction !== 1) {
        togglePlay();
      }
      return;
    }
    // ⏮/⏭ the previous/next episode, like the media controls' next/previous
    // do on Vega. Tizen only: with no system media session nothing took
    // them (web/remote.ts maps 10232/10233), so they did nothing at all.
    if (Platform.OS === 'web' && (media === 'skip_backward' || media === 'skip_forward')) {
      if (evt.eventKeyAction !== 1) {
        if (media === 'skip_backward') {
          mediaKeys.current.previous();
        } else {
          mediaKeys.current.next();
        }
      }
      return;
    }
    const barSeek = overlay && onBar.current && isSeek;
    if (overlay && !seekKey) {
      bumpOverlay();
      if (!barSeek) {
        return;
      }
    }
    // A skip button or the countdown has focus: ←/→ move between its
    // buttons, the other keys still bring up the overlay below.
    if (isSeek && !seekKey && promptKey && !barSeek) {
      return;
    }
    if (isSeek && !req.isLive) {
      const e = engine.current;
      if (!e) {
        return;
      }
      const dir = evt.eventType === 'right' || media === 'fastforward' ? 1 : -1;
      if (evt.eventKeyAction === 1) {
        commitHeld();
        return;
      }
      const h = held.current;
      const now = Date.now();
      // Still the same hold: repeats come every ~200 ms.
      const same = h.dir === dir && now - h.at < HELD_COMMIT_MS;
      const base = same ? h.target : e.position;
      const count = same ? h.count + 1 : 1;
      const step = count > HELD_AFTER ? SEEK_STEP_HELD : SEEK_STEP;
      const max = e.duration > 0 ? e.duration - 1 : base + step;
      const target = Math.max(0, Math.min(max, base + dir * step));
      held.current = {dir, count, target, at: now};
      setPreview(target);
      if (heldCommit.current) {
        clearTimeout(heldCommit.current);
      }
      heldCommit.current = setTimeout(commitHeld, HELD_COMMIT_MS);
      return;
    }
    if (evt.eventKeyAction === 1) {
      return;
    }
    // OK reaches the focus catcher's onPress.
    if (media !== 'select' && media !== 'enter') {
      bumpOverlay();
    }
  };
  // Registered once: the callback below never changes identity.
  useTVEventHandler(useCallback(evt => keyHandler.current(evt), []));

  useEffect(() => {
    const sub = keplerBack.addEventListener('hardwareBackPress', () => {
      // The access request's own Back (Rifiuta) comes first, even when this
      // listener re-registered after it.
      if (remoteAccessAsking()) {
        return false;
      }
      stillWatching.current.noteInput();
      if (asking) {
        onExit();
      } else if (info) {
        setInfo(null);
        bumpOverlay();
      } else if (panel === 'queue') {
        // Indietro sulla «Coda»: la chiude e rimette il fuoco sul pulsante.
        backToQueue.current = true;
        setPanel(null);
        bumpOverlay();
      } else if (panel && panel !== 'master') {
        masterRow.current = panel;
        setPanel('master');
      } else if (panel) {
        setPanel(null);
        bumpOverlay();
      } else if (cancelSkipRef.current()) {
        // Indietro ferma il conto della sigla: il pulsante resta.
      } else if (overlay && phase.kind === 'playing' && !paused) {
        setOverlay(false);
      } else {
        onExit();
      }
      return true;
    });
    return () => sub.remove();
  }, [panel, info, overlay, phase.kind, paused, asking, onExit, keplerBack, bumpOverlay]);

  // Stable identity: InfoPanel is memoised, and a fresh arrow each render
  // (~4 a second) would defeat it.
  const closeInfo = useCallback(() => {
    setInfo(null);
    bumpOverlay();
  }, [bumpOverlay]);

  function openInfo() {
    const r = reqRef.current;
    const ep = r.nav?.episodes[r.nav.index];
    const base = playerInfoBase({
      title: r.title,
      showTitle: r.showTitle,
      seasonNumber: r.seasonNumber,
      episodeNumber: r.episodeNumber,
      year: r.year,
      rating: r.rating,
      durationSeconds: engine.current?.duration ?? 0,
      genres: r.genres,
      plot: r.plot,
      isLive: r.isLive,
      kind: ep?.kind,
      episodePlot: ep?.plot,
      airDate: ep?.airDate,
      version: r.sources.length > 1 ? r.sourceLabel : '',
      numbering: numberingOf(r.pluginId, r.parentId),
    });
    // The episode's own id when the list is known; the stream id otherwise
    // (details of a source id may not exist: the base then stays as is).
    const itemId = ep?.id ?? r.streamId;
    setPanel(null);
    setOverlay(false);
    setInfo({base, details: loadPlayerInfo(base, r.pluginId, itemId, r.parentId)});
  }

  const switchSource = (id: string) => {
    const src = req.sources.find(s => s.id === id);
    if (!src || src.id === req.streamId) {
      setPanel(null);
      return;
    }
    flushProgress();
    failover.current?.switchedTo(src.id);
    sourceMemory.remember(req.pluginId, req.parentId, src.label);
    const at = engine.current && !req.isLive ? engine.current.position : 0;
    const next = {
      ...req,
      streamId: src.id,
      sourceLabel: src.label,
      startAt: at,
    };
    setReq(next);
    start(next, false);
  };

  const shownPos = preview ?? position;
  const progress = duration > 0 ? Math.min(1, shownPos / duration) : 0;
  const heading = (!song && req.showTitle) || req.title;
  const sub = song
    ? req.artist || req.showTitle
    : req.showTitle
    ? [episodeBadge(req.seasonNumber, req.episodeNumber, numberingOf(req.pluginId, req.parentId)), req.title]
        .filter(Boolean)
        .join('  ·  ')
    : listen
    ? ''
    : req.sourceLabel;

  // "Disponibile solo in inglese" while it loads (languageNotice): a version
  // other than the profile's preferred one is never a surprise.
  const preferredLanguage = useMemo(() => parsePreferredLanguage(prefsJson), [prefsJson]);
  const languageNote = req.isLive
    ? ''
    : languageNotice(req.sources, req.sources.find(x => x.id === req.streamId) ?? null, preferredLanguage);

  // For VOD the item's sources are its languages: they live under Audio,
  // together with the stream's own audio tracks when it has several.
  // Of something to listen to they are file formats: nothing to choose.
  const languages = !req.isLive && !listen && req.sources.length > 1 ? req.sources : [];
  const activeAudio = audio.find(t => t.active);
  const activeText = text.find(t => t.active);
  const activeVideo = video.find(t => t.active);
  const done = () => {
    setPanel(null);
    bumpOverlay();
  };
  const audioValue =
    [languages.length ? req.sourceLabel : '', audio.length > 1 ? activeAudio?.label ?? '' : '']
      .filter(Boolean)
      .join(' · ') || '—';

  // The Samsung TV's own player has normal speed only: no choice to offer.
  const speeds = engine.current?.speeds ?? PLAYBACK_SPEEDS;
  let panelTitle = 'Impostazioni';
  let panelItems: PanelItem[] = [];
  if (panel === 'master') {
    panelItems = [
      ...(languages.length || audio.length > 1
        ? [
            {
              key: 'audio',
              label: 'Audio',
              value: audioValue,
              onPress: () => setPanel('audio'),
            },
          ]
        : []),
      ...(video.length
        ? [
            {
              key: 'video',
              label: 'Video',
              value: activeVideo?.label ?? '—',
              onPress: () => setPanel('video'),
            },
          ]
        : []),
      {
        key: 'format',
        label: 'Formato',
        value: VIEW_MODES.find(m => m.id === viewMode)?.label ?? '',
        onPress: () => setPanel('format'),
      },
      ...(!req.isLive && speeds.length > 1
        ? [
            {
              key: 'speed',
              label: 'Velocità',
              value: playbackSpeedLabel(speed),
              onPress: () => setPanel('speed'),
            },
          ]
        : []),
      ...(text.length
        ? [
            {
              key: 'text',
              label: 'Sottotitoli',
              value: activeText?.label ?? 'Disattivati',
              onPress: () => setPanel('text'),
            },
          ]
        : []),
      ...(req.isLive && req.sources.length > 1
        ? [
            {
              key: 'source',
              label: 'Sorgente',
              value: req.sourceLabel,
              onPress: () => setPanel('source'),
            },
          ]
        : []),
    ] as (PanelItem & {value?: string})[];
  } else if (panel === 'audio') {
    panelTitle = 'Audio';
    panelItems = [
      ...(languages.length && audio.length > 1 ? [{key: 'h-lang', label: 'LINGUA', heading: true}] : []),
      ...languages.map(src => ({
        key: `s${src.id}`,
        label: src.label || 'Sorgente',
        active: src.id === req.streamId,
        onPress: () => {
          switchSource(src.id);
          done();
        },
      })),
      ...(languages.length && audio.length > 1 ? [{key: 'h-track', label: 'TRACCIA AUDIO', heading: true}] : []),
      ...(audio.length > 1
        ? audio.map(t => ({
            key: t.id,
            label: t.label,
            active: t.active,
            onPress: () => {
              engine.current?.selectAudio(t.id);
              audioPref.remember(t.label);
              done();
            },
          }))
        : []),
    ];
  } else if (panel === 'video') {
    panelTitle = 'Video';
    panelItems = video.map(t => ({
      key: t.id,
      label: t.label,
      active: t.active,
      onPress: () => {
        engine.current?.selectVideo(t.id);
        done();
      },
    }));
  } else if (panel === 'format') {
    panelTitle = 'Formato';
    panelItems = VIEW_MODES.map(m => ({
      key: m.id,
      label: m.label,
      active: m.id === viewMode,
      onPress: () => {
        setViewMode(m.id);
        setMode(m.id);
        done();
      },
    }));
  } else if (panel === 'speed') {
    panelTitle = 'Velocità';
    panelItems = speeds.map(v => ({
      key: `x${v}`,
      label: playbackSpeedLabel(v),
      active: Math.abs(v - speed) < 0.001,
      onPress: () => {
        speedRef.current = v;
        setSpeed(v);
        engine.current?.setRate(v);
        done();
      },
    }));
  } else if (panel === 'text') {
    panelTitle = 'Sottotitoli';
    panelItems = [
      {
        key: 'off',
        label: 'Disattivati',
        active: !activeText,
        onPress: () => {
          subsAuto.current.user = true;
          engine.current?.selectText(null);
          done();
        },
      },
      ...text.map(t => ({
        key: t.id,
        label: t.label,
        active: t.active,
        onPress: () => {
          subsAuto.current.user = true;
          engine.current?.selectText(t.id);
          done();
        },
      })),
    ];
  } else if (panel === 'source') {
    panelTitle = 'Sorgente';
    panelItems = req.sources.map(src => ({
      key: src.id,
      label: src.label || 'Sorgente',
      active: src.id === req.streamId,
      onPress: () => {
        switchSource(src.id);
        done();
      },
    }));
  } else if (panel === 'queue' && req.nav) {
    // I brani in coda, in ordine di riproduzione: quello in corso è
    // evidenziato e ci sopra va il fuoco (prima riga selezionata).
    const nav = req.nav;
    panelTitle = 'Coda';
    panelItems = playOrder.map(i => ({
      key: `q${i}`,
      label: nav.episodes[i].title,
      active: i === nav.index,
      onPress: () => playFromQueue(i),
    }));
  }
  const selectable = panelItems.filter(i => !i.heading);
  const firstKey = // Back from «Video»: on «Video», as player_settings_panel.dart.
    (
      (panel === 'master' ? selectable.find(i => i.key === masterRow.current) : selectable.find(i => i.active)) ??
      selectable[0]
    )?.key;
  const box = surfaceBox(viewMode, W, H, videoSize.w, videoSize.h);
  const surfaceStyle = useMemo(
    () => [styles.surface, box],
    // box is rebuilt on every render; its inputs are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [viewMode, W, H, videoSize.w, videoSize.h],
  );
  const onSurfaceCreated = useCallback((h: string) => {
    surfaceHandle.current = h;
    if (engine.current) {
      engine.current.setSurface(h);
    } else {
      pendingSurfaceStop.current?.();
      pendingSurfaceStop.current = pendingSurface(engine, h);
    }
  }, []);
  const onSurfaceDestroyed = useCallback((h: string) => {
    if (surfaceHandle.current === h) {
      surfaceHandle.current = null;
    }
    engine.current?.clearSurface(h);
  }, []);
  const onCaptionsCreated = useCallback((h: string) => {
    captionsHandle.current = h;
    engine.current?.setCaptions(h);
  }, []);

  // `info` too: the panel holds no focusable, so a mounted catcher keeps the
  // focus and the OK that closes the panel would also pause the video.
  const catcherOn =
    !panel &&
    !info &&
    !(phase.kind === 'playing' && (overlay || promptKey)) &&
    phase.kind !== 'error' &&
    phase.kind !== 'elsewhere' &&
    !asking;
  const promptBottom = px(overlay ? 300 : 119);

  // Trapped as a whole: the details page below keeps its focusables, and
  // with the overlay hidden the catcher is the only thing to focus here.
  return (
    <TVFocusGuideView
      // The web build shows only this subtree while the TV's own player
      // draws under the page (web/index.html, body.avplay).
      nativeID="pileus-player"
      style={styles.root}
      trapFocusUp
      trapFocusDown
      trapFocusLeft
      trapFocusRight>
      <VideoSurface
        style={surfaceStyle}
        onCreated={onSurfaceCreated}
        onDestroyed={onSurfaceDestroyed}
        onCaptions={onCaptionsCreated}
      />
      {subText ? (
        <View style={[styles.subsWrap, {bottom: subStyle.bottomPadding}]} pointerEvents="none">
          <Text
            style={[
              styles.subs,
              {
                fontSize: subStyle.fontSize,
                lineHeight: subStyle.fontSize * 1.4,
                color: argbToCss(subStyle.colorArgb),
              },
              subStyle.bgEnabled ? styles.subsBg : styles.subsShadow,
            ]}>
            {subText}
          </Text>
        </View>
      ) : null}
      {listen && req.poster ? (
        <View style={styles.center} pointerEvents="none">
          <Image
            source={{uri: backdropSrc(fullCoverUrl(req.poster), coverSize, true)}}
            style={{width: coverSize, height: coverSize, borderRadius: px(18)}}
            resizeMode="cover"
          />
        </View>
      ) : null}
      {catcherOn ? <FocusCatcher onPress={phase.kind === 'playing' ? togglePlay : bumpOverlay} /> : null}

      <Presence feature="player">
        {phase.kind === 'resolving' || phase.kind === 'opening' ? (
          // player_loading_backdrop.dart: the title's picture, darkened, with
          // its name and where it starts — instead of a bare black screen.
          <View style={[styles.backdrop, listen && styles.backdropClear]} pointerEvents="none">
            {req.poster && !listen ? (
              <Image
                source={{uri: backdropSrc(req.poster, W, true)}}
                style={[StyleSheet.absoluteFill, styles.backdropImage]}
                resizeMode="cover"
              />
            ) : null}
            <Gradient name="playerBottom" direction="toBottom" />
            <View style={styles.backdropText}>
              {heading ? (
                <Text style={styles.backdropTitle} numberOfLines={2}>
                  {heading}
                </Text>
              ) : null}
              {[sub, !req.isLive && req.startAt > 0 ? `Riprende da ${fmtClock(req.startAt)}` : '', languageNote]
                .filter(Boolean)
                .map(l => (
                  <Text key={l} style={styles.backdropLine}>
                    {l}
                  </Text>
                ))}
            </View>
          </View>
        ) : null}
      </Presence>
      <Presence feature="player">
        {phase.kind === 'resolving' || phase.kind === 'opening' || (buffering && phase.kind === 'playing') ? (
          <View style={styles.center} pointerEvents="none">
            <Spinner size="large" color={colors.textHigh} />
            {phase.kind === 'resolving' && phase.message ? <Text style={styles.status}>{phase.message}</Text> : null}
          </View>
        ) : null}
      </Presence>

      <Presence feature="player">
        {phase.kind === 'playing' && overlay && !info ? (
          // ↑ leaves it only for «Salta sigla» / «Prossimo episodio», above the bar.
          <TVFocusGuideView
            style={StyleSheet.absoluteFill}
            trapFocusUp={!promptKey}
            trapFocusDown
            trapFocusLeft
            trapFocusRight>
            <FadeIn dy={-px(28)} duration={260} feature="player" style={styles.top}>
              <Gradient name="playerTop" direction="toBottom" />
              <Text style={styles.title} numberOfLines={1}>
                {heading}
              </Text>
              {sub ? (
                <Text style={styles.subtitle} numberOfLines={1}>
                  {sub}
                </Text>
              ) : null}
            </FadeIn>
            <FadeIn dy={px(36)} duration={260} feature="player" style={styles.bottom}>
              {/* Only the top had a scrim: on a bright live (no letterbox
                bars) the unfocused buttons vanished into the picture. */}
              <Gradient name="playerBottom" direction="toBottom" />
              {req.isLive ? (
                <View style={styles.liveRow}>
                  <View style={styles.liveBadge}>
                    <Text style={styles.liveText}>IN DIRETTA</Text>
                  </View>
                </View>
              ) : (
                <SeekRow
                  progress={progress}
                  elapsed={fmtClock(shownPos)}
                  left={duration > 0 ? `-${fmtClock(duration - shownPos)}` : '--:--'}
                  self={barRef}
                  down={playBtn}
                  up={promptKey === 'banner' ? bannerBtn : skipBtn}
                  upKey={promptKey}
                  onPress={togglePlay}
                  onFocusChange={on => {
                    onBar.current = on;
                    if (on) {
                      bumpOverlay();
                    } else {
                      // Left halfway through a move: go where it had got to.
                      commitHeld();
                    }
                  }}>
                  {/* Skip intervals over the fill, coloured by type (player_seek_bar.dart). */}
                  {duration > 0
                    ? skips.map(k => (
                        <View
                          key={`${k.type}${k.start}`}
                          style={[
                            styles.skipMark,
                            {backgroundColor: SKIP_COLORS[k.type]},
                            {
                              left: `${(k.start / duration) * 100}%`,
                              width: `${((Math.min(k.end, duration) - k.start) / duration) * 100}%`,
                            },
                          ]}
                        />
                      ))
                    : null}
                </SeekRow>
              )}
              <View style={styles.controls}>
                {hasPrev ? (
                  <ControlButton
                    icon="skipPrevious"
                    onPress={() => (song ? stepQueue(-1) : goToEpisode(-1))}
                    onFocus={bumpOverlay}
                  />
                ) : null}
                {!req.isLive ? (
                  <ControlButton label="−10" onPress={() => seekBy(-SEEK_STEP)} onFocus={bumpOverlay} />
                ) : null}
                {!req.isLive || paused ? (
                  <ControlButton
                    ref={playBtn}
                    icon={paused ? 'play' : 'pause'}
                    onPress={togglePlay}
                    onFocus={bumpOverlay}
                  />
                ) : null}
                {!req.isLive ? (
                  <ControlButton label="+10" onPress={() => seekBy(SEEK_STEP)} onFocus={bumpOverlay} />
                ) : null}
                {hasNext ? (
                  <ControlButton
                    icon="skipNext"
                    onPress={() => (song ? stepQueue(1) : goToEpisode(1))}
                    onFocus={bumpOverlay}
                  />
                ) : null}
                {switching ? <Spinner color={colors.textHigh} /> : null}
                <View style={styles.spacer} />
                {/* Solo la musica ha una coda (audio/playerQueue.ts). */}
                {song ? (
                  <ControlButton
                    ref={queueBtn}
                    icon="playlist"
                    label="Coda"
                    onPress={() => setPanel('queue')}
                    onFocus={bumpOverlay}
                  />
                ) : null}
                {song ? (
                  <ControlButton
                    label={shuffle ? 'Casuale: sì' : 'Casuale: no'}
                    onPress={() => setShuffle(s => !s)}
                    onFocus={bumpOverlay}
                  />
                ) : null}
                {song ? (
                  <ControlButton
                    label={REPEAT_LABELS[repeat]}
                    onPress={() => setRepeat(nextRepeat(repeat))}
                    onFocus={bumpOverlay}
                  />
                ) : null}
                {req.isLive ? (
                  <ControlButton
                    icon={muted ? 'volumeOff' : 'volumeUp'}
                    label={muted ? 'Audio' : 'Muto'}
                    onPress={toggleMute}
                    onFocus={bumpOverlay}
                  />
                ) : null}
                {req.isLive ? (
                  <ControlButton
                    // No pause button on a live: the overlay's focus lands here.
                    ref={paused ? undefined : playBtn}
                    icon="refresh"
                    label="Riavvia"
                    onPress={restartPlayer}
                    onFocus={bumpOverlay}
                  />
                ) : null}
                <ControlButton icon="info" onPress={openInfo} onFocus={bumpOverlay} />
                <ControlButton
                  icon="settings"
                  onPress={() => {
                    masterRow.current = null;
                    setPanel('master');
                  }}
                  onFocus={bumpOverlay}
                />
              </View>
            </FadeIn>
          </TVFocusGuideView>
        ) : null}
      </Presence>

      <Presence feature="player">
        {muted && !overlay && phase.kind === 'playing' ? (
          <View style={styles.mutedBadge} pointerEvents="none">
            <Icon name="volumeOff" size={px(30)} color={colors.textHigh} />
          </View>
        ) : null}
      </Presence>

      <Presence feature="player">
        {showSkip && skip ? (
          <View style={[styles.promptRow, {bottom: promptBottom}]}>
            <PromptButton
              onFocusChange={promptFocus}
              down={overlay ? barRef : undefined}
              ref={skipBtn}
              icon={outroToNext ? 'skipNext' : 'fastForward'}
              label={
                outroToNext
                  ? 'Prossimo episodio'
                  : SKIP_LABELS[skip.type] + (skipLeft !== null ? ` (${skipLeft} s)` : '')
              }
              onPress={() => takeSkip(skip)}
            />
            <PromptButton
              onFocusChange={promptFocus}
              down={overlay ? barRef : undefined}
              icon="close"
              onPress={() => {
                autoSkip.current.settle(skip);
                setSkipLeft(null);
                setSkipDismissed(skip);
              }}
            />
          </View>
        ) : null}
      </Presence>

      <Presence feature="player">
        {showBanner ? (
          <View style={[styles.banner, {bottom: promptBottom + px(showSkip ? 110 : 0)}]}>
            <Text style={styles.bannerLabel}>
              {bannerSecs !== null ? `Prossimo episodio in ${bannerSecs}s` : 'Prossimo episodio'}
            </Text>
            {nextEp ? (
              <MetaWithKind
                parts={[episodeTitle(nextEp, req.showTitle)]}
                kind={nextEp.kind}
                style={styles.bannerTitle}
              />
            ) : null}
            <View style={styles.bannerActions}>
              <PromptButton
                onFocusChange={promptFocus}
                down={overlay ? barRef : undefined}
                ref={bannerBtn}
                icon="skipNext"
                label="Vai subito"
                primary
                onPress={() => {
                  setBannerDismissed(true);
                  goToEpisode(1);
                }}
              />
              <PromptButton
                onFocusChange={promptFocus}
                down={overlay ? barRef : undefined}
                icon="close"
                onPress={() => {
                  setBannerDismissed(true);
                  if (skip?.type === 'ed') {
                    setSkipDismissed(skip);
                  }
                  // «Mai da solo» at the end of the file: nothing else to press.
                  if (engine.current?.paused) {
                    bumpOverlay();
                  }
                }}
              />
            </View>
          </View>
        ) : null}
      </Presence>

      <Presence feature="player">
        {phase.kind === 'playing' && !overlay && preview !== null ? (
          <View style={styles.previewChip} pointerEvents="none">
            <Text style={styles.previewText}>
              {fmtClock(preview)} / {fmtClock(duration)}
            </Text>
          </View>
        ) : null}
      </Presence>

      <Presence feature="player">
        {info ? <InfoPanel base={info.base} details={info.details} onClose={closeInfo} /> : null}
      </Presence>
      <Presence feature="player">
        {panel ? (
          <FadeIn dx={px(80)} duration={240} feature="player" style={styles.panelWrap}>
            <TVFocusGuideView style={styles.panel} trapFocusUp trapFocusDown trapFocusLeft trapFocusRight>
              <Text style={styles.panelTitle}>{panelTitle}</Text>
              {/* Room for a focused row's zoom: the scroll view clipped
                  its sides. */}
              <ScrollView key={panel} style={styles.panelScroll} contentContainerStyle={styles.panelList}>
                {panelItems.map(it =>
                  it.heading ? (
                    <Text key={it.key} style={styles.panelHeading}>
                      {it.label}
                    </Text>
                  ) : (
                    <PanelRow
                      key={it.key}
                      label={it.label}
                      value={(it as PanelItem & {value?: string}).value}
                      active={it.active}
                      first={it.key === firstKey}
                      onPress={() => it.onPress?.()}
                    />
                  ),
                )}
              </ScrollView>
            </TVFocusGuideView>
          </FadeIn>
        ) : null}
      </Presence>

      <Presence feature="player">
        {asking ? (
          <PopIn style={styles.dialogScrim} feature="player">
            <View style={styles.dialog}>
              <Text style={styles.dialogTitle}>{stillWatchingMessage(req.showTitle)}</Text>
              <View style={styles.dialogActions}>
                <FocusButton
                  label="Continua"
                  primary
                  hasTVPreferredFocus
                  onPress={() => {
                    setAsking(false);
                    goToEpisode(1);
                  }}
                />
                <FocusButton label="Esci" onPress={onExit} />
              </View>
            </View>
          </PopIn>
        ) : null}
      </Presence>

      <Presence feature="player">
        {phase.kind === 'error' || phase.kind === 'elsewhere' ? (
          <PopIn style={styles.dialogScrim} feature="player">
            <View style={styles.dialog}>
              <Text style={styles.dialogTitle}>
                {phase.kind === 'elsewhere' ? 'Profilo in uso su un altro dispositivo' : 'Impossibile riprodurre'}
              </Text>
              <Text style={styles.dialogText}>{phase.message}</Text>
              <View style={styles.dialogActions}>
                {phase.kind === 'elsewhere' ? (
                  <FocusButton
                    label="Guarda qui"
                    primary
                    hasTVPreferredFocus
                    onPress={() => start({...reqRef.current, startAt: retryAt()}, true)}
                  />
                ) : (
                  <FocusButton
                    label="Riprova"
                    primary
                    hasTVPreferredFocus
                    onPress={() => {
                      setAttempt(a => a + 1);
                      start({...reqRef.current, startAt: retryAt()}, false);
                    }}
                  />
                )}
                <FocusButton label="Indietro" onPress={onExit} />
              </View>
              {attempt > 2 ? (
                <Text style={styles.dialogHint}>Se continua, prova un'altra sorgente dalla scheda.</Text>
              ) : null}
            </View>
          </PopIn>
        ) : null}
      </Presence>
    </TVFocusGuideView>
  );
}

/**
 * The seek bar with its times: ↑ from the buttons gets here, ←/→ then move
 * along it (the screen's key handler) and ↓ goes back to play/pause. As wide as
 * the row, times included, so nothing lies beside it for ←/→ to reach.
 */
function SeekRow({
  progress,
  elapsed,
  left,
  self,
  down,
  up,
  upKey,
  onPress,
  onFocusChange,
  children,
}: {
  progress: number;
  elapsed: string;
  left: string;
  self: React.RefObject<View | null>;
  /** Where ↓ goes. */
  down: React.RefObject<View | null>;
  /** Where ↑ goes while `upKey` says something is there. */
  up: React.RefObject<View | null>;
  upKey: string;
  onPress: () => void;
  onFocusChange: (on: boolean) => void;
  /** Marks over the track. */
  children?: React.ReactNode;
}) {
  const [focused, setFocused] = useState(false);
  const [below, setBelow] = useState<number | undefined>(undefined);
  useEffect(() => setBelow(findNodeHandle(down.current) ?? undefined), [down]);
  const [above, setAbove] = useState<number | undefined>(undefined);
  useEffect(() => setAbove(upKey ? findNodeHandle(up.current) ?? undefined : undefined), [up, upKey]);
  const change = useRef(onFocusChange);
  change.current = onFocusChange;
  // The controls going away take the focus with them, with no onBlur.
  useEffect(() => () => change.current(false), []);
  const zoom = useFocusScale(focused, 1.6);
  return (
    <TVFocusGuideView trapFocusLeft trapFocusRight>
      <Pressable
        ref={self}
        accessibilityLabel="Barra di avanzamento"
        {...({nextFocusDown: below, nextFocusUp: above} as object)}
        onFocus={() => {
          setFocused(true);
          change.current(true);
        }}
        onBlur={() => {
          setFocused(false);
          change.current(false);
        }}
        onPress={onPress}
        style={styles.barRow}>
        <Text style={styles.time}>{elapsed}</Text>
        <View style={[styles.track, focused && styles.trackFocused]}>
          <View style={[styles.fill, {width: `${progress * 100}%`}]} />
          {children}
          <Animated.View
            collapsable={false}
            style={[styles.knob, {left: `${progress * 100}%`, transform: [{scale: zoom}]}]}
          />
        </View>
        <Text style={styles.time}>{left}</Text>
      </Pressable>
    </TVFocusGuideView>
  );
}

/** Invisible full-screen target holding focus while no control is shown. */
function FocusCatcher({onPress}: {onPress: () => void}) {
  const ref = useRef<View>(null);
  useEffect(() => focusSoon(() => ref.current), []);
  return <Pressable ref={ref} accessibilityLabel="Riproduzione" onPress={onPress} style={styles.catcher} />;
}

// The surface can be created before the engine exists (it's mounted first):
// keep the handle and hand it over once the engine is up.
// The surface and captions views, apart from the rest of the screen: that
// re-renders on every timeupdate (~4 a second), and these re-rendered with it
// (505 KeplerVideoSurfaceView renders in a few minutes on the Select). With
// stable callbacks they render only when the surface box changes.
const VideoSurface = memo(function VideoSurface({
  style,
  onCreated,
  onDestroyed,
  onCaptions,
}: {
  style: unknown;
  onCreated: (h: string) => void;
  onDestroyed: (h: string) => void;
  onCaptions: (h: string) => void;
}) {
  return (
    <>
      <KeplerVideoSurfaceView
        style={style as never}
        onSurfaceViewCreated={onCreated}
        onSurfaceViewDestroyed={onDestroyed}
      />
      <KeplerCaptionsView show style={styles.captions} onCaptionViewCreated={onCaptions} />
    </>
  );
});

function pendingSurface(engine: React.MutableRefObject<PlayerEngine | null>, handle: string) {
  const t = setInterval(() => {
    if (engine.current) {
      engine.current.setSurface(handle);
      clearInterval(t);
    }
  }, 100);
  const guard = setTimeout(() => clearInterval(t), 60000);
  return () => {
    clearInterval(t);
    clearTimeout(guard);
  };
}

const styles = scaledStyles({
  root: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000',
    overflow: 'hidden',
  },
  // Subtitle sizes are the profile's own (Flutter logical px = dp), so
  // they're given inline, outside the 1080p-scaled sheet.
  subsWrap: {position: 'absolute', left: 0, right: 0, alignItems: 'center'},
  subs: {
    fontWeight: '500',
    textAlign: 'center',
    paddingHorizontal: 12,
    maxWidth: '80%',
  },
  subsBg: {backgroundColor: 'rgba(0,0,0,0.667)'},
  subsShadow: {textShadowColor: 'rgba(0,0,0,0.9)', textShadowRadius: 6},
  catcher: {...StyleSheet.absoluteFillObject, backgroundColor: 'transparent'},
  captions: {...StyleSheet.absoluteFillObject, backgroundColor: 'transparent'},
  center: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 20,
  },
  backdrop: {...StyleSheet.absoluteFillObject, backgroundColor: '#000'},
  backdropClear: {backgroundColor: 'transparent'},
  backdropImage: {opacity: 0.45},
  backdropText: {position: 'absolute', left: 80, right: 80, bottom: 72},
  backdropTitle: {
    color: '#fff',
    fontSize: 52,
    fontWeight: '700',
    lineHeight: 60,
  },
  backdropLine: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 30,
    fontWeight: '600',
    marginTop: 12,
  },
  status: {color: colors.textMid, fontSize: 24},
  mutedBadge: {
    position: 'absolute',
    top: 40,
    right: 48,
    padding: 12,
    borderRadius: 30,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  top: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    paddingHorizontal: 64,
    paddingTop: 48,
    paddingBottom: 80,
  },
  title: {color: colors.textHigh, fontSize: 40, fontWeight: '800'},
  subtitle: {color: colors.textMid, fontSize: 24, marginTop: 6},
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 64,
    paddingTop: 120,
    paddingBottom: 48,
  },
  barRow: {flexDirection: 'row', alignItems: 'center', gap: 20},
  time: {
    color: colors.textHigh,
    fontSize: 22,
    minWidth: 110,
    textAlign: 'center',
  },
  track: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(242,242,240,0.25)',
    justifyContent: 'center',
  },
  trackFocused: {backgroundColor: 'rgba(242,242,240,0.5)'},
  fill: {height: 6, borderRadius: 3, backgroundColor: colors.primary},
  skipMark: {position: 'absolute', top: 0, height: 6, borderRadius: 3},
  knob: {
    position: 'absolute',
    width: 18,
    height: 18,
    marginLeft: -9,
    borderRadius: 9,
    backgroundColor: colors.textHigh,
  },
  liveRow: {flexDirection: 'row'},
  liveBadge: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: 'rgba(229,57,53,0.9)',
  },
  liveText: {color: '#fff', fontSize: 20, fontWeight: '800', letterSpacing: 1},
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginTop: 28,
  },
  spacer: {flex: 1},
  ctrl: {
    minWidth: 72,
    height: 72,
    borderRadius: 36,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    justifyContent: 'center',
    // Dark glass, not 12% white: a white tint vanished on a bright live
    // picture (no letterbox bars under the row) and the gradient images
    // barely show over the video plane.
    backgroundColor: 'rgba(16,16,24,0.62)',
  },
  ctrlWide: {paddingHorizontal: 28},
  ctrlFocused: {backgroundColor: colors.textHigh},
  ctrlText: {color: colors.textHigh, fontSize: 22, fontWeight: '600'},
  ctrlTextFocused: {color: colors.bg},
  previewChip: {
    position: 'absolute',
    bottom: 64,
    alignSelf: 'center',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.7)',
  },
  previewText: {color: colors.textHigh, fontSize: 28, fontWeight: '700'},
  promptRow: {
    position: 'absolute',
    right: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  prompt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    paddingHorizontal: 48,
    paddingVertical: 28,
    borderRadius: 16,
    borderWidth: 3,
    borderColor: 'rgba(255,255,255,0.54)',
    backgroundColor: 'rgba(0,0,0,0.75)',
  },
  promptPrimary: {
    backgroundColor: colors.textHigh,
    borderColor: 'transparent',
    paddingVertical: 20,
    paddingHorizontal: 40,
  },
  promptClose: {
    padding: 20,
    borderRadius: 40,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.3)',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  promptFocused: {
    borderColor: colors.primary,
    backgroundColor: colors.primary,
  },
  promptText: {color: colors.textHigh, fontSize: 34, fontWeight: '600'},
  promptTextPrimary: {fontSize: 28, fontWeight: '700'},
  promptTextDark: {color: colors.bg},
  banner: {
    position: 'absolute',
    right: 48,
    maxWidth: 760,
    paddingLeft: 40,
    paddingRight: 32,
    paddingVertical: 32,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.24)',
    backgroundColor: 'rgba(0,0,0,0.85)',
  },
  bannerLabel: {
    color: 'rgba(255,255,255,0.54)',
    fontSize: 26,
    letterSpacing: 0.6,
  },
  bannerTitle: {
    color: colors.textHigh,
    fontSize: 32,
    fontWeight: '600',
    marginTop: 8,
  },
  bannerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    marginTop: 28,
  },
  panelWrap: {position: 'absolute', top: 0, bottom: 0, right: 0, width: 520},
  panelScroll: {marginHorizontal: -8},
  panelList: {paddingHorizontal: 8, paddingVertical: 4},
  panel: {
    flex: 1,
    paddingTop: 48,
    paddingHorizontal: 24,
    backgroundColor: 'rgba(20,20,40,0.96)',
    borderLeftWidth: 1,
    borderLeftColor: colors.border,
  },
  panelTitle: {
    color: colors.textHigh,
    fontSize: 30,
    fontWeight: '700',
    marginBottom: 16,
    marginLeft: 12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: 'transparent',
    marginBottom: 6,
  },
  rowFocused: {
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.primary,
    backgroundColor: 'rgba(124,106,247,0.16)',
  },
  rowText: {flex: 1, color: colors.textMid, fontSize: 24},
  rowValue: {
    color: colors.textLow,
    fontSize: 20,
    maxWidth: 220,
    marginRight: 4,
  },
  panelHeading: {
    color: colors.textLow,
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 1.2,
    marginTop: 14,
    marginBottom: 6,
    marginLeft: 16,
  },
  surface: {position: 'absolute'},
  rowTextOn: {color: colors.textHigh},
  check: {color: colors.primary, fontSize: 26, fontWeight: '800'},
  dialogScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialog: {
    width: 900,
    padding: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  dialogTitle: {color: colors.textHigh, fontSize: 32, fontWeight: '700'},
  dialogText: {
    color: colors.textMid,
    fontSize: 24,
    marginTop: 14,
    lineHeight: 34,
  },
  dialogActions: {flexDirection: 'row', gap: 24, marginTop: 32},
  dialogHint: {color: colors.textLow, fontSize: 20, marginTop: 20},
});
