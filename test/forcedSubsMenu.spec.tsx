// Seen on the 2018 Samsung: the TV shows "Italian [Forced]", the menu ticks
// "Disattivati". Turning the forced ones on fires 'tracks' inside the handler
// of 'tracks', and the outer one then put back the list it had read before.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {StreamSource} from '../src/gen/media';

/** The subtitle the engine really has on. */
let mockOn = '';
/** What the screen hands the phone, and shows in its menu. */
let mockControl: any = null;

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

const engines: Array<{fire(type: string): void}> = [];
jest.mock('../src/player/engine', () => ({
  PlayerEngine: class {
    private handlers = new Map<string, Array<(arg?: unknown) => void>>();
    position = 600;
    duration = 1800;
    paused = false;
    lastError = '';
    cues = {textAt: () => ''};
    constructor() {
      engines.push(this as any);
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
    play() {}
    pause() {}
    seek() {}
    selectAudio() {}
    // Like the real ones: 'tracks' fires inside the call.
    selectText(id: string | null) {
      mockOn = id ?? '';
      this.fire('tracks');
    }
    // The engine's own getters: a new array, a new object, every call.
    audioTracks() {
      return [{id: 'a0', label: 'Italian', language: 'ita', active: true}];
    }
    textTracks() {
      return [
        {id: 't4', label: 'Italian [Forced]', language: 'ita', forced: true, active: mockOn === 't4'},
        {id: 't5', label: 'Italian', language: 'ita', active: mockOn === 't5'},
      ];
    }
    videoTracks() {
      return [];
    }
    get videoSize() {
      return {w: 1280, h: 720};
    }
  },
}));

const mockBack: Array<() => boolean> = [];
const dims = {width: 1920, height: 1080, scale: 1, fontScale: 1};
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => undefined,
    useKeplerBackHandler: () => ({
      addEventListener: (_: string, f: () => boolean) => {
        mockBack.push(f);
        return {remove: () => mockBack.splice(mockBack.indexOf(f), 1)};
      },
    }),
    useKeplerAppStateManager: () => ({getComponentInstance: () => null}),
    useWindowDimensions: () => dims,
    Platform: {...actual.Platform, OS: 'web'},
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

jest.mock('@amazon-devices/react-native-w3cmedia', () => ({
  KeplerVideoSurfaceView: (p: object) => require('react').createElement('VideoSurface', p),
  KeplerCaptionsView: () => null,
}));
jest.mock('@amazon-devices/react-native-svg', () => ({SvgXml: () => null}));

const mockAuth = {profile: {preferencesJson: '{"v":1}'}, session: {deviceId: 'tv-1'}};
jest.mock('../src/state/auth', () => ({useAuth: () => mockAuth}));
jest.mock('../src/core/remote', () => ({
  attachRemotePlayer: (c: unknown) => {
    mockControl = c;
  },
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
  nav: {
    episodes: [
      {id: 'ep-1', title: 'Episodio 1', thumb: '', episodeNumber: 1, seasonNumber: 1},
      {id: 'ep-2', title: 'Episodio 2', thumb: '', episodeNumber: 2, seasonNumber: 1},
    ],
    index: 1,
    seasonIds: ['s1'],
    seasonIndex: 0,
    seriesPoster: '',
  },
};

async function flush() {
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

it('forced subtitles turned on by the player: the menu says they are on', async () => {
  let r: TestRenderer.ReactTestRenderer | null = null;
  act(() => {
    r = TestRenderer.create(<PlayerScreen request={request} onExit={() => {}} />);
  });
  await flush();
  act(() => engines[0].fire('playing'));
  act(() => engines[0].fire('tracks'));
  await flush();
  expect(mockOn).toBe('t4');
  expect(mockControl.state().subtitleId).toBe('t4');
  act(() => r?.unmount());
});

it('Back from a page of the menu lands on its row, not on the first one', async () => {
  let r: TestRenderer.ReactTestRenderer | null = null;
  act(() => {
    r = TestRenderer.create(<PlayerScreen request={request} onExit={() => {}} />);
  });
  await flush();
  act(() => engines[engines.length - 1].fire('playing'));
  act(() => engines[engines.length - 1].fire('tracks'));
  await flush();
  const rows = () => r!.root.findAll(n => typeof n.type === 'function' && 'first' in n.props && 'label' in n.props);
  const row = (label: string) => rows().find(n => n.props.label === label)!;
  const first = () => rows().find(n => n.props.first)?.props.label;
  const gear = () =>
    r!.root.findAll(n => typeof n.type !== 'string' && n.props.icon === 'settings' && n.props.onPress)[0];
  act(() => gear().props.onPress());
  expect(first()).toBe('Formato');
  act(() => row('Sottotitoli').props.onPress());
  act(() => void mockBack[mockBack.length - 1]());
  expect(first()).toBe('Sottotitoli');
  // Opened afresh, the menu starts from the top again.
  act(() => void mockBack[mockBack.length - 1]());
  act(() => gear().props.onPress());
  expect(first()).toBe('Formato');
  act(() => r?.unmount());
});
