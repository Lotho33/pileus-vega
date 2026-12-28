// A film that didn't start put Shaka's whole message on the screen: JSON,
// stack, paths of the build machine.

jest.mock('@amazon-devices/react-native-async-storage__async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => {}),
}));
jest.mock('@amazon-devices/react-native-w3cmedia', () => ({
  VideoPlayer: class {
    async initialize() {}
    addEventListener() {}
    removeEventListener() {}
    play() {}
    pause() {}
  },
}));
let mockFailure: any;
jest.mock('../src/player/shakaSetup', () => ({
  loadShaka: () => ({
    Player: class {
      configure() {}
      getConfiguration() {
        return {adaptationSetCriteriaFactory: () => () => undefined, abr: {enabled: true}};
      }
      addEventListener() {}
      getNetworkingEngine() {
        return {clearAllRequestFilters() {}, registerRequestFilter() {}};
      }
      async load() {
        throw mockFailure;
      }
    },
  }),
}));

import {errorForLog, mediaErrorText, shakaErrorText} from '../src/player/errorText';
import {PlayerEngine} from '../src/player/shakaEngine';

const RAW =
  'Shaka Error MANIFEST.CONTENT_UNSUPPORTED_BY_BROWSER ({"uri":"http://10.0.0.9:8096/v/master.m3u8?ApiKey=SEGRETO"}) ' +
  'at /home/x/build/shaka.js:12:3';
const failure = (code: number, data: unknown[] = []) => Object.assign(new Error(RAW), {code, data});

describe('a load that fails', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  const open = async (e: unknown) => {
    mockFailure = e;
    const engine = new PlayerEngine();
    await engine.init();
    await expect(engine.open('http://h/proxy/playlist.m3u8?uid=u')).rejects.toBe(e);
    return engine.lastError;
  };

  it('4032: a sentence on the screen, the detail in the log without address or key', async () => {
    expect(await open(failure(4032))).toBe(
      'Questa TV non riesce a riprodurre il formato di questo video (codice 4032).',
    );
    const log = warn.mock.calls.flat().join(' ');
    expect(log).toContain('CONTENT_UNSUPPORTED_BY_BROWSER');
    expect(log).not.toMatch(/SEGRETO|10\.0\.0\.9/);
  });

  it('any other code: a plain sentence with the number', async () => {
    expect(await open(failure(3016))).toBe('Riproduzione non riuscita (codice 3016).');
  });

  it('replaced by another load: no error to show', async () => {
    expect(await open(failure(7000))).toBe('');
  });
});

it('HTTP errors keep the status PlayerScreen looks for', () => {
  expect(shakaErrorText({code: 1001, data: ['http://h/s.ts?ApiKey=k', 409]})).toMatch(/HTTP 409\b/);
  expect(mediaErrorText({code: 2, message: 'HTTP 409 on http://h/f'})).toMatch(/HTTP 409\b/);
  expect(mediaErrorText({code: 4, message: 'MEDIA_ERR at /home/x'})).toBe('Riproduzione non riuscita (codice 4).');
  expect(shakaErrorText(undefined)).toBe('Riproduzione non riuscita.');
});

it('the log keeps the file name, never host, query or key', () => {
  const s = errorForLog({code: 1001, message: 'x', data: ['https://h.example:8096/a/seg1.ts?ApiKey=SEGRETO', 404]});
  expect(s).toContain('seg1.ts');
  expect(s).not.toMatch(/SEGRETO|h\.example/);
  expect(errorForLog({data: [{api_key: 'SEGRETO'}]})).not.toContain('SEGRETO');
});
