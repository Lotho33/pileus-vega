// The remote's media keys: Vega hands them to the media session in focus,
// never to the app as key events. The films' player and the music's claim it
// with their own actions.

import type {IMediaControlHandlerAsync, ITimeValue} from '@amazon-devices/kepler-media-controls';

/** What the remote's media keys do in the player (attachMediaControls). */
export interface MediaKeyActions {
  play: () => void;
  pause: () => void;
  toggle: () => void;
  /** One step back (-1) or on (+1); `seconds` when the system names a size. */
  seekBy: (dir: -1 | 1, seconds?: number) => void;
  seekTo: (seconds: number) => void;
  next: () => void;
  previous: () => void;
}

/** `v`: the media element, whose own handler knows the session's state. */
export function mediaControlHandler(a: MediaKeyActions, v: any): IMediaControlHandlerAsync {
  const secs = (t?: ITimeValue) => (t ? t.seconds + t.nanoseconds / 1e9 : 0);
  const run = (f: () => void) => async () => f();
  const none = async () => {};
  return {
    handlePlay: run(a.play),
    handlePause: run(a.pause),
    handleTogglePlayPause: run(a.toggle),
    handleStop: run(a.pause),
    handleStartOver: run(() => a.seekTo(0)),
    handleFastForward: run(() => a.seekBy(1)),
    handleRewind: run(() => a.seekBy(-1)),
    handleSkipForward: async d => a.seekBy(1, secs(d)),
    handleSkipBackward: async d => a.seekBy(-1, secs(d)),
    handleSeek: async p => a.seekTo(secs(p)),
    handleNext: run(a.next),
    handlePrevious: run(a.previous),
    handleSetPlaybackSpeed: none,
    handleSetAudioVolume: none,
    handleSetAudioTrack: none,
    handleEnableTextTrack: none,
    handleDisableTextTrack: none,
    handleEnableShuffle: none,
    handleSetRepeatMode: none,
    handleSetRating: none,
    handleGetMetadataInfo: async () => ({} as any),
    handleCustomAction: none,
    // The session's state (playing, position) the system asks for: the
    // player's own handler knows it.
    handleGetSessionState: async id => (await v.mediaControlHandler?.handleGetSessionState?.(id)) ?? [],
  };
}
