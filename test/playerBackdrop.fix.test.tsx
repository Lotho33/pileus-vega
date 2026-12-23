// The player's loading backdrop is a full-screen picture like the hero's and
// the details' ones: it must go through mycelium's /img proxy too, or a
// plugin's original poster (often a 4K upload) is downloaded and decoded on
// a Fire TV while the stream resolves.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const images: Array<string> = [];
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const react = require('react');
  const over: Record<string, unknown> = {
    // Every picture drawn under this screen, in mount order.
    Image: (p: {source?: {uri?: string}}) => {
      react.useEffect(() => {
        images.push(p.source?.uri ?? '');
      }, []);
      return null;
    },
    TVFocusGuideView: (p: object) => react.createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
    useKeplerAppStateManager: () => ({addEventListener: () => ({remove: () => {}})}),
    // A plain 1080p panel, without the hook's native subscription.
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 1, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

jest.mock('@amazon-devices/react-native-svg', () => ({SvgXml: () => null}));
jest.mock('@amazon-devices/react-native-w3cmedia', () => ({
  KeplerVideoSurfaceView: () => null,
  KeplerCaptionsView: () => null,
  VideoPlayer: class {},
  WebCrypto: {},
}));

// The engine is only built once a stream resolves, and the resolve never
// answers here: the screen stays in `resolving`, the phase that shows it.
jest.mock('../src/player/engine', () => ({PlayerEngine: class {}}));
jest.mock('../src/core/api', () => {
  const pending = () => new Promise(() => {});
  return {mycelium: new Proxy({}, {get: () => pending})};
});
jest.mock('../src/state/auth', () => ({useAuth: () => ({profile: null, session: {deviceId: 'tv-1'}})}));

import {PlayerScreen} from '../src/player/PlayerScreen';
import {setImageProxyBase} from '../src/core/images';
import {emptyRequest} from '../src/player/session';

/** The plugin's own host: not TMDB, not Jellyfin, so only `proxy` reduces it. */
const PLUGIN_POSTER = 'https://cdn.example.org/media/posters/abcd original.jpg';

function mount(poster: string) {
  images.length = 0;
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(
      <PlayerScreen request={emptyRequest({pluginId: 'p1', streamId: 's1', poster, title: 'Il titolo'})} onExit={() => {}} />,
    );
  });
  return () => act(() => r.unmount());
}

describe('player loading backdrop', () => {
  beforeEach(() => setImageProxyBase('http://mycelium.local:8080'));
  afterEach(() => setImageProxyBase(''));

  it('a plugin poster is scaled through /img, like every other full-screen backdrop', () => {
    const unmount = mount(PLUGIN_POSTER);
    try {
      // The poster's own host, or the proxy carrying it (the URL is base64
      // inside /img): either way, this screen's picture.
      const drawn = images.filter(u => /^https?:\/\/(cdn\.example\.org|mycelium\.local)/.test(u));
      expect(drawn).toHaveLength(1);
      expect(drawn[0]).toMatch(/^http:\/\/mycelium\.local:8080\/img\?u=[\w-]+&w=1280$/);
    } finally {
      unmount();
    }
  });

  it('a TMDB poster still gets its own rendition, not the proxy', () => {
    const unmount = mount('https://image.tmdb.org/t/p/original/abcd.jpg');
    try {
      expect(images).toContain('https://image.tmdb.org/t/p/w1280/abcd.jpg');
    } finally {
      unmount();
    }
  });
});