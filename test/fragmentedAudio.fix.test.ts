import {audioManifest, fragmentedAudio} from '../src/player/fragmented';

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const txt = (s: string) => s.split('').map(c => c.charCodeAt(0));
const box = (kind: string, ...body: number[][]) => {
  const b = ([] as number[]).concat(...body);
  return [...u32(b.length + 8), ...txt(kind), ...b];
};
const file = (track: string, fragments = true) => [
  ...box('ftyp', txt('dash'), u32(0)),
  ...box(
    'moov',
    box('mvhd', u32(0), u32(0), u32(0), u32(44100), u32(44100 * 197)),
    ...(fragments ? [box('mvex', u32(0))] : []),
    box('hdlr', txt(track)),
    box('stsd', txt(track === 'soun' ? 'mp4a' : 'mp4aavc1')),
  ),
  ...box('sidx', u32(0), u32(1)),
  ...u32(1816),
  ...txt('moof'),
];
const URL = 'http://h:8000/proxy/segment.ts?url=a&b=1';

test('a song in fragments gets a manifest on its own index', () => {
  const b = new Uint8Array(file('soun'));
  const xml = audioManifest(b, URL)!;
  const at = String.fromCharCode(...Array.from(b)).indexOf('sidx') - 4;
  expect(xml).toContain(`indexRange="${at}-${at + 15}"`);
  expect(xml).toContain(`range="0-${at - 1}"`);
  expect(xml).toContain('PT197.000S');
  expect(xml).toContain('url=a&amp;b=1</BaseURL>');
});

test('a film, a whole file and other formats are left to the TV', () => {
  expect(audioManifest(new Uint8Array(file('vide')), URL)).toBeNull();
  expect(audioManifest(new Uint8Array(file('soun', false)), URL)).toBeNull();
  expect(audioManifest(new Uint8Array(txt('ID3 an mp3 podcast episode')), URL)).toBeNull();
  expect(audioManifest(new Uint8Array(file('soun').slice(0, 60)), URL)).toBeNull();
});

test('asks only the proxy, and never downloads a whole file', async () => {
  const real = globalThis.fetch;
  const body = jest.fn(async () => new Uint8Array(file('soun')).buffer);
  const f = jest.fn(async () => ({status: 200, arrayBuffer: body}));
  globalThis.fetch = f as any;
  try {
    expect(await fragmentedAudio('http://nas/film.mp4')).toBeNull();
    expect(f).not.toHaveBeenCalled();
    expect(await fragmentedAudio(URL)).toBeNull();
    expect(body).not.toHaveBeenCalled();
    f.mockImplementation(async () => ({status: 206, arrayBuffer: body}));
    expect(await fragmentedAudio(URL)).toMatch(/^data:application\/dash\+xml,/);
  } finally {
    globalThis.fetch = real;
  }
});
