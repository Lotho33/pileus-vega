// The seek bar with the remote: ↑ from the buttons lands on it, ←/→ then move
// along it with the controls up, and leaving it halfway keeps the move.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {StreamSource} from '../src/gen/media';

const mockSeeks: number[] = [];
let mockKey: (e: {eventType: string; eventKeyAction?: number}) => void = () => {};

jest.mock('../src/core/api', () => {
  const stub: Record<string, (...a: never[]) => Promise<unknown>> = {
    getStreams: async (_pluginId: string, mediaId: string) => [
      {id: 'src-' + mediaId, label: 'Server', quality: '', isLive: false, path: []},
    ],
    resolveStream: async () => ({
      resolvedUrl: 'https://example.test/v.m3u8',
      httpHeaders: {},
      isLive: false,
      extra: {skip_times: '[{"skipType":"op","interval":{"startTime":500,"endTime":590}}]'},
    }),
  };
  return {mycelium: new Proxy(stub, {get: (t, k) => (typeof k === 'string' && k in t ? t[k] : async () => ({}))})};
});

const mockFocused: string[] = [];
jest.mock('../src/core/focus', () => ({
  ...jest.requireActual('../src/core/focus'),
  focusSoon: (get: () => {props?: {accessibilityLabel?: string}} | null) => {
    const t = setTimeout(() => mockFocused.push(get()?.props?.accessibilityLabel ?? '?'), 0);
    return () => clearTimeout(t);
  },
}));
const engines: Array<{position: number; fire(type: string): void}> = [];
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
    seek(t: number) {
      mockSeeks.push(t);
    }
    selectAudio() {}
    // Like the real ones: 'tracks' fires inside the call.
    selectText() {
      this.fire('tracks');
    }
    // The engine's own getters: a new array, a new object, every call.
    audioTracks() {
      return [{id: 'a0', label: 'Italian', language: 'ita', active: true}];
    }
    textTracks() {
      return [
        {id: 't4', label: 'Italian [Forced]', language: 'ita', forced: true, active: false},
        {id: 't5', label: 'Italian', language: 'ita', active: false},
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
    useTVEventHandler: (f: typeof mockKey) => {
      mockKey = f;
    },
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

test('←/→ sulla barra saltano, sui pulsanti no; uscirne conclude il salto', async () => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<PlayerScreen request={request} onExit={() => {}} />);
  });
  await flush();
  act(() => engines[0].fire('playing'));
  await flush();
  const bar = () =>
    r.root.findAll(n => n.props.accessibilityLabel === 'Barra di avanzamento' && n.props.onFocus)[0].props;
  const key = (eventType: string, eventKeyAction = 0) => act(() => mockKey({eventType, eventKeyAction}));

  key('right');
  key('right', 1);
  expect(mockSeeks).toEqual([]);

  act(() => bar().onFocus());
  key('right');
  expect(mockSeeks).toEqual([]);
  key('right', 1);
  expect(mockSeeks).toEqual([610]);

  // ↓ before the key is released: the move is not lost.
  key('left');
  act(() => bar().onBlur());
  expect(mockSeeks).toEqual([610, 590]);
  key('left');
  key('left', 1);
  expect(mockSeeks).toHaveLength(2);
  act(() => r.unmount());
});

test('entrando nella sigla dalla barra il fuoco resta lì; dai pulsanti va al prompt', async () => {
  engines.length = 0;
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<PlayerScreen request={request} onExit={() => {}} />);
  });
  await flush();
  act(() => engines[0].fire('playing'));
  const settle = () => act(() => new Promise<void>(ok => setTimeout(ok, 20)));
  const at = async (pos: number) => {
    engines[0].position = pos;
    act(() => engines[0].fire('timeupdate'));
    await settle();
  };
  await settle();
  const bar = () =>
    r.root.findAll(n => n.props.accessibilityLabel === 'Barra di avanzamento' && n.props.onFocus)[0].props;
  act(() => bar().onFocus());
  mockFocused.length = 0;
  await at(550);
  expect(r.root.findAll(n => n.props.accessibilityLabel === 'Salta sigla').length).toBeGreaterThan(0);
  expect(mockFocused).toEqual([]);

  await at(600);
  act(() => bar().onBlur());
  await at(550);
  expect(mockFocused).toHaveLength(1);
  act(() => r.unmount());
});
