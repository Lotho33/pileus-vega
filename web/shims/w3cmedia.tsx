// @amazon-devices/react-native-w3cmedia on the web build.
//
// On Vega, VideoPlayer is a native stand-in for HTMLVideoElement that shaka
// drives through MSE, and the picture goes to a KeplerVideoSurfaceView whose
// handle the screen hands to the player. In a browser the real thing exists:
// VideoPlayer *is* a <video>, and the surface view is a box the <video> is
// moved into when the player gets its handle.
import React, {useEffect, useRef} from 'react';
import {View, ViewProps} from 'react-native';
import {surfaces} from '../surfaces';

let nextId = 1;

export interface VideoPlayer extends HTMLVideoElement {
  initialize(): Promise<void>;
  deinitialize(): Promise<void>;
  setSurfaceHandle(h: string): void;
  clearSurfaceHandle(h: string): void;
  setCaptionViewHandle(h: string): void;
  setMediaControlFocus(...a: unknown[]): void;
}

function attach(v: HTMLVideoElement, handle: string) {
  const box = surfaces.get(handle);
  if (box && v.parentElement !== box) {
    box.appendChild(v);
  }
}

// The type above and this constructor share the name, as in the Vega module.
// eslint-disable-next-line no-redeclare
export const VideoPlayer = function VideoPlayer(this: unknown) {
  const v = document.createElement('video') as VideoPlayer;
  v.setAttribute('playsinline', '');
  v.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;background:#000;object-fit:contain';
  v.initialize = async () => {};
  v.deinitialize = async () => {
    v.pause();
    v.removeAttribute('src');
    try {
      v.load();
    } catch {
      // Already torn down.
    }
    v.remove();
  };
  v.setSurfaceHandle = h => attach(v, h);
  v.clearSurfaceHandle = h => {
    if (v.parentElement && v.parentElement === surfaces.get(h)) {
      v.remove();
    }
  };
  // The app draws its own subtitles (player/subtitles.ts).
  v.setCaptionViewHandle = () => {};
  v.setMediaControlFocus = () => {};
  return v;
} as unknown as {new (): VideoPlayer};

export interface AudioPlayer extends HTMLAudioElement {
  initialize(): Promise<void>;
  deinitialize(): Promise<void>;
  setMediaControlFocus(...a: unknown[]): void;
}

// eslint-disable-next-line no-redeclare
export const AudioPlayer = function AudioPlayer(this: unknown) {
  const a = document.createElement('audio') as AudioPlayer;
  a.initialize = async () => {};
  a.deinitialize = async () => {
    a.pause();
    a.removeAttribute('src');
    try {
      a.load();
    } catch {
      // Already torn down.
    }
  };
  // The keys come as TV events here (web/remote.ts).
  a.setMediaControlFocus = () => {};
  return a;
} as unknown as {new (): AudioPlayer};

export function KeplerVideoSurfaceView({
  style,
  onSurfaceViewCreated,
  onSurfaceViewDestroyed,
}: ViewProps & {
  onSurfaceViewCreated?: (handle: string) => void;
  onSurfaceViewDestroyed?: (handle: string) => void;
}) {
  const ref = useRef<any>(null);
  const created = useRef(onSurfaceViewCreated);
  const destroyed = useRef(onSurfaceViewDestroyed);
  created.current = onSurfaceViewCreated;
  destroyed.current = onSurfaceViewDestroyed;
  useEffect(() => {
    const el = ref.current as HTMLElement | null;
    if (!el) {
      return;
    }
    const handle = `surface${nextId++}`;
    surfaces.set(handle, el);
    created.current?.(handle);
    return () => {
      destroyed.current?.(handle);
      surfaces.delete(handle);
    };
  }, []);
  // data-pileus-surface: index.html clears its black while AVPlay plays, so
  // the TV's video plane under the page shows through.
  return (
    <View
      ref={ref}
      {...({dataSet: {pileusSurface: '1'}} as object)}
      style={[{overflow: 'hidden', backgroundColor: '#000'}, style as any]}
    />
  );
}

export function KeplerCaptionsView(_props: ViewProps & {show?: boolean; onCaptionViewCreated?: (h: string) => void}) {
  return null;
}

export const WebCrypto = (globalThis as any).crypto;
export const TextDecoder = (globalThis as any).TextDecoder;
