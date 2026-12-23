// Regression (audit: «la traccia audio scelta dal telefono non viene
// ricordata»): il ramo remoto del telecomando faceva solo
// selectAudio() + setAudio(), senza audioPref.remember() come il pannello TV
// e senza marcare la scelta come voluntas utens (a differenza dei
// sottotitoli, che mettono subsAuto.user = true). Con la label non
// memorizzata, start() del prossimo episodio richiama audioPref.reset() e
// pick() riporta la lingua preferita di prima.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {StreamSource} from '../src/gen/media';
import type {RemotePlayerControl} from '../src/core/remote';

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
  /** The track id selectAudio() last got, or undefined. */
  selected: string | undefined;
  fire(type: string): void;
}
const engines: FakeEngine[] = [];
const audioTracks = () => [
  {id: 'en', label: 'English', language: 'en', active: true},
  {id: 'it', label: 'Italiano', language: 'it', active: false},
];
jest.mock('../src/player/engine', () => ({
  PlayerEngine: class {
    private handlers = new Map<string, Array<(arg?: unknown) => void>>();
    position = 600;
    duration = 1800;
    paused = false;
    lastError = '';
    selected: string | undefined;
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
    play() {}
    pause() {}
    seek() {}
    selectAudio(id: string) {
      this.selected = id;
    }
    audioTracks() {
      return audioTracks();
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
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
    useKeplerAppStateManager: () => ({getComponentInstance: () => null}),
    useWindowDimensions: () => dims,
  };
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

// The control a player hands to core/remote: its handle() is what a phone's
// command goes through.
const attached: RemotePlayerControl[] = [];
jest.mock('../src/core/remote', () => ({
  attachRemotePlayer: (c: RemotePlayerControl) => {
    attached.push(c);
  },
  detachRemotePlayer: () => undefined,
  remoteAccessAsking: () => false,
  remoteChanged: () => undefined,
}));

import AsyncStorage from '@amazon-devices/react-native-async-storage__async-storage';
import {loadLanguageMemory, setLanguageProfile} from '../src/core/language';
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

/** A command as the server sends it to the TV. */
const command = (patch: Record<string, unknown>) => ({
  seq: 1,
  fromDeviceId: 'phone',
  fromLabel: 'Telefono',
  profileId: 'p1',
  ...patch,
});

async function flush() {
  for (let i = 0; i < 20; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('the audio track a phone picked', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;

  beforeEach(async () => {
    engines.length = 0;
    attached.length = 0;
    // The profile's remembered audio language: «Italiano», from an earlier
    // explicit pick (the TV panel's remember()).
    await AsyncStorage.setItem('pileus.lang.v1', JSON.stringify({'audio:p1': 'Italiano'}));
    setLanguageProfile('p1');
    await loadLanguageMemory();
  });
  afterEach(() => {
    act(() => r?.unmount());
    r = null;
    setLanguageProfile('');
  });

  /** Mount, play, and let the engine report its tracks. */
  async function mountPlaying() {
    act(() => {
      r = TestRenderer.create(<PlayerScreen request={request} onExit={() => {}} />);
    });
    await flush();
    act(() => engines[engines.length - 1].fire('playing'));
    await flush();
    act(() => engines[engines.length - 1].fire('tracks'));
    await flush();
  }

  it('is remembered, so the next episode does not go back to the old one', async () => {
    await mountPlaying();
    // The remembered language is applied on the tracks event.
    expect(engines[0].selected).toBe('it');

    // «Guarda su TV» → the phone changes the audio track to English.
    act(() => attached[0].handle(command({audioId: 'en'})));
    await flush();
    expect(engines[0].selected).toBe('en');

    // Next episode (a new player, as start() does per episode): the pick
    // must not drag it back to «Italiano».
    act(() => r?.unmount());
    r = null;
    await mountPlaying();
    expect(engines[1].selected).not.toBe('it');
  });
});
