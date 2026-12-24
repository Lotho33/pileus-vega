// Leaving the player while the stream still resolves left pendingSurface()'s
// 100 ms poll running: it only stopped when an engine showed up or after the
// 60 s guard, so every open/back stacked another timer (and held the screen's
// engine ref) for a minute on a Fire TV.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const react = require('react');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => react.createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
    useKeplerAppStateManager: () => ({addEventListener: () => ({remove: () => {}})}),
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 1, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

// The surface the video engine attaches to: it exists before the engine does,
// which is exactly when the screen starts polling for it.
jest.mock('@amazon-devices/react-native-w3cmedia', () => {
  const react = require('react');
  return {
    KeplerVideoSurfaceView: (p: {
      onSurfaceViewCreated?: (h: string) => void;
      onSurfaceViewDestroyed?: (h: string) => void;
    }) => {
      react.useEffect(() => {
        p.onSurfaceViewCreated?.('surface-1');
        return () => p.onSurfaceViewDestroyed?.('surface-1');
      }, []);
      return null;
    },
    KeplerCaptionsView: () => null,
    VideoPlayer: class {},
    WebCrypto: {},
  };
});

jest.mock('@amazon-devices/react-native-svg', () => ({SvgXml: () => null}));
// The resolve never answers, so the screen stays in `resolving` with no engine.
jest.mock('../src/player/engine', () => ({PlayerEngine: class {}}));
jest.mock('../src/core/api', () => {
  const pending = () => new Promise(() => {});
  return {mycelium: new Proxy({}, {get: () => pending})};
});
jest.mock('../src/state/auth', () => ({useAuth: () => ({profile: null, session: {deviceId: 'tv-1'}})}));

import {PlayerScreen} from '../src/player/PlayerScreen';
import {emptyRequest} from '../src/player/session';

/** The 100 ms polls still armed, by id. */
let live: number[] = [];
let rawSetInterval!: typeof setInterval;
let rawClearInterval!: typeof clearInterval;

function mount() {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(
      <PlayerScreen
        request={emptyRequest({pluginId: 'p1', streamId: 's1', poster: '', title: 'Il titolo'})}
        onExit={() => {}}
      />,
    );
  });
  return r;
}

describe('il poll della surface while the player is still resolving', () => {
  beforeEach(() => {
    live = [];
    // Fake timers, but async act() drives itself with setImmediate: faking it
    // makes it never flush.
    jest.useFakeTimers({doNotFake: ['setImmediate']});
    rawSetInterval = globalThis.setInterval;
    rawClearInterval = globalThis.clearInterval;
    globalThis.setInterval = ((fn: unknown, ms?: number, ...rest: unknown[]) => {
      const id = (rawSetInterval as (...a: unknown[]) => number)(fn, ms, ...rest);
      if (ms === 100) {
        live.push(id);
      }
      return id;
    }) as typeof setInterval;
    globalThis.clearInterval = ((id: number) => {
      live = live.filter(x => x !== id);
      rawClearInterval(id as never);
    }) as typeof clearInterval;
  });

  afterEach(() => {
    globalThis.setInterval = rawSetInterval;
    globalThis.clearInterval = rawClearInterval;
    jest.useRealTimers();
  });

  it('leaving the player before the engine exists stops the poll', () => {
    const r = mount();
    // The premise: the surface was created while the engine was still missing,
    // and the poll is still armed a second later.
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(live).toHaveLength(1);

    act(() => r.unmount());
    expect(live).toHaveLength(0);
  });

  it('opening again after going back arms one poll, not two', () => {
    const first = mount();
    act(() => {
      jest.advanceTimersByTime(500);
    });
    expect(live).toHaveLength(1);
    act(() => first.unmount());
    expect(live).toHaveLength(0);
    const second = mount();
    expect(live).toHaveLength(1);
    act(() => second.unmount());
    expect(live).toHaveLength(0);
  });
});
