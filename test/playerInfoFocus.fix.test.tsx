// Regression (audit: «con il pannello Info aperto il «Riproduzione» invisibile
// a tutto schermo resta in focus: OK chiude il pannello *e* mette in pausa il
// video»): catcherOn non escludeva `info`, quindi il FocusCatcher full-screen
// restava montato sotto InfoPanel — che non ha nessun focusable
// (ScrollView focusable={false}, solo Text) — e ci teneva il focus. Un OK
// chiudeva il pannello (useTVEventHandler di InfoPanel) *e* arrivava al
// catcher, il cui onPress è togglePlay(): il video andava in pausa.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {Text as RNText} from 'react-native';
import type {StreamSource} from '../src/gen/media';

// On device kepler broadcasta ogni tasto a tutti i listener registrati: qui il
// player e il pannello Info entrambi mettono un callback in questa lista.
const live: Array<(e: {eventType: string; eventKeyAction?: number}) => void> = [];

jest.mock('../src/core/api', () => {
  const stub: Record<string, (...a: never[]) => Promise<unknown>> = {
    getStreams: async (_pluginId: string, mediaId: string) => [
      {id: 'src-' + mediaId, label: 'Server', quality: '', isLive: false, path: []},
    ],
    resolveStream: async () => ({
      resolvedUrl: 'https://example.test/v.m3u8',
      httpHeaders: {},
      isLive: false,
      extra: {},
    }),
  };
  return {mycelium: new Proxy(stub, {get: (t, k) => (typeof k === 'string' && k in t ? t[k] : async () => ({}))})};
});

interface FakeEngine {
  paused: boolean;
  fire(type: string): void;
}
const engines: FakeEngine[] = [];
jest.mock('../src/player/engine', () => ({
  PlayerEngine: class {
    private handlers = new Map<string, Array<(arg?: unknown) => void>>();
    position = 600;
    duration = 1800;
    paused = false;
    lastError = '';
    cues = {textAt: () => ''};
    constructor() {
      engines.push(this as unknown as FakeEngine);
    }
    fire(type: string) {
      this.handlers.get(type)?.forEach(cb => cb());
    }
    async init() {}
    async attachMediaControls() {}
    async open() {}
    async destroy() {}
    on(type: string, cb: (arg?: unknown) => void) {
      const list = this.handlers.get(type) ?? [];
      list.push(cb);
      this.handlers.set(type, list);
      return () => {};
    }
    setRate() {}
    setMuted() {}
    setSurface() {}
    setCaptions() {}
    play() {
      this.paused = false;
    }
    pause() {
      this.paused = true;
    }
    seek() {}
    audioTracks() {
      return [];
    }
    textTracks() {
      return [];
    }
    videoTracks() {
      return [];
    }
    get videoSize() {
      return {w: 0, h: 0};
    }
  },
}));

const dims = {width: 1920, height: 1080, scale: 1, fontScale: 1};
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const {useEffect: useReactEffect} = require('react');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: (cb: (e: {eventType: string; eventKeyAction?: number}) => void) => {
      useReactEffect(() => {
        live.push(cb);
        return () => {
          const i = live.indexOf(cb);
          if (i >= 0) {
            live.splice(i, 1);
          }
        };
      }, [cb]);
    },
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
    useKeplerAppStateManager: () => ({getComponentInstance: () => null}),
    useWindowDimensions: () => dims,
  };
  // A Proxy, not a spread: the module's exports are lazy getters.
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

jest.mock('@amazon-devices/react-native-w3cmedia', () => ({
  KeplerVideoSurfaceView: (p: object) => require('react').createElement('VideoSurface', p),
  KeplerCaptionsView: () => null,
}));
jest.mock('@amazon-devices/react-native-svg', () => ({SvgXml: () => null}));

jest.mock('../src/state/auth', () => ({
  useAuth: () => ({profile: {preferencesJson: '{}'}, session: {deviceId: 'tv-1'}}),
}));
jest.mock('../src/core/remote', () => ({
  attachRemotePlayer: () => undefined,
  detachRemotePlayer: () => undefined,
  remoteAccessAsking: () => false,
  remoteChanged: () => undefined,
}));

import {PlayerScreen} from '../src/player/PlayerScreen';
import type {PlayRequest} from '../src/player/session';

const sources: StreamSource[] = [{id: 'src-ep-2', label: 'Server', quality: '', isLive: false, path: []}];

const request: PlayRequest = {
  pluginId: 'p',
  streamId: 'src-ep-2',
  sourceLabel: 'Server',
  parentId: 'series',
  title: 'Episodio 2',
  showTitle: 'Serie',
  poster: '',
  plot: '',
  genres: [],
  rating: 0,
  year: 2020,
  seasonNumber: 1,
  episodeNumber: 2,
  startAt: 0,
  isLive: false,
  sources,
};

/** Let start() and the promise chains run to the end. */
async function flush() {
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('the info panel over the full-screen focus catcher', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;

  beforeEach(() => {
    live.length = 0;
    engines.length = 0;
    jest.useFakeTimers({doNotFake: ['setImmediate']});
  });
  afterEach(() => {
    act(() => r?.unmount());
    r = null;
    jest.useRealTimers();
  });

  const mount = () => {
    act(() => {
      r = TestRenderer.create(<PlayerScreen request={request} onExit={() => {}} />);
    });
  };

  /** The player mounted and playing, controls hidden after HIDE_AFTER_MS. */
  async function playingNoControls() {
    mount();
    await flush();
    act(() => engines[0].fire('playing'));
    await flush();
    act(() => jest.advanceTimersByTime(5100));
    await flush();
  }

  /** One remote key, broadcast to every listener as on device. */
  function press(eventType: string) {
    act(() => {
      for (const cb of [...live]) {
        cb({eventType, eventKeyAction: 0});
      }
    });
  }

  // Host nodes only: the label propagates through FocusCatcher → Pressable.
  const catcher = () =>
    (r?.root.findAll(
      n =>
        typeof n.type === 'string' && (n.props as {accessibilityLabel?: string}).accessibilityLabel === 'Riproduzione',
    ) ?? []) as TestRenderer.ReactTestInstance[];

  /** The catcher's onPress: the composite that carries it (Pressable). */
  const catcherPress = () =>
    (r?.root.findAll(
      n =>
        (n.props as {accessibilityLabel?: string}).accessibilityLabel === 'Riproduzione' &&
        typeof (n.props as {onPress?: unknown}).onPress === 'function',
    ) ?? [])[0] as TestRenderer.ReactTestInstance | undefined;

  const infoPanelOpen = () =>
    (r?.root.findAll(n => n.type === RNText && String(n.props.children).includes('scorri')) ?? []).length > 0;

  it('leaves no full-screen catcher under the info panel', async () => {
    await playingNoControls();
    // Without controls the catcher is the only focusable: it holds the focus.
    expect(catcher()).toHaveLength(1);

    press('info');
    await flush();
    expect(infoPanelOpen()).toBe(true);
    // InfoPanel has no focusable, so a mounted catcher keeps the focus and
    // takes the next OK.
    expect(catcher()).toHaveLength(0);
  });

  it('closes the panel with OK without pausing the video', async () => {
    await playingNoControls();
    press('info');
    await flush();
    expect(infoPanelOpen()).toBe(true);

    // One OK press does two things at once on device: the JS listeners close
    // the panel, and the native press lands on the focusable holding the
    // focus (the app relies on this: «OK reaches the focus catcher's
    // onPress»). Capture it before the panel closing re-renders.
    const focusedPress = (catcherPress()?.props as {onPress?: () => void} | undefined)?.onPress ?? null;
    press('select');
    if (focusedPress) {
      act(() => focusedPress());
    }
    await flush();
    act(() => jest.advanceTimersByTime(400));
    await flush();

    expect(infoPanelOpen()).toBe(false);
    expect(engines[0].paused).toBe(false);
  });
});
