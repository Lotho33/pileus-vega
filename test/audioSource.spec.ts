// Samsung: a song in AAC through MSE (its own player stops at 10 s), the rest
// straight to the <audio>.
const mockManifest = jest.fn();
const mockPlayers: any[] = [];
jest.mock('../src/player/fragmented', () => ({
  DASH_TYPE: 'application/dash+xml',
  fragmentedAudio: (...a: unknown[]) => mockManifest(...a),
}));
jest.mock('../src/player/shakaSetup', () => ({
  loadShaka: () => ({
    Player: function () {
      const p = {
        on: null as any,
        addEventListener: (_: string, f: any) => (p.on = f),
        attach: jest.fn(async () => {}),
        load: jest.fn(async () => {}),
        destroy: jest.fn(async () => {}),
      };
      mockPlayers.push(p);
      return p;
    },
  }),
}));
import {setSource} from '../src/audio/source.web';

const settle = () => new Promise<void>(r => setTimeout(() => r(), 0));
beforeEach(() => void (mockPlayers.length = 0));

test('a podcast goes straight to the player', async () => {
  mockManifest.mockResolvedValue(null);
  const a = {src: ''};
  const ready = jest.fn();
  await setSource(a, 'http://h/p.mp3', () => {}, ready);
  expect(ready).toHaveBeenCalledTimes(1);
  expect(a.src).toBe('http://h/p.mp3');
  expect(mockPlayers).toHaveLength(0);
});

test('a song in fragments plays through MSE; errors are told until it is let go', async () => {
  mockManifest.mockResolvedValue('data:x');
  const a = {src: ''};
  const errors: string[] = [];
  const letGo = await setSource(
    a,
    'http://h/s',
    m => errors.push(m),
    () => {},
  );
  await settle();
  const [p] = mockPlayers;
  expect(a.src).toBe('');
  expect(p.attach).toHaveBeenCalledWith(a);
  expect(p.load).toHaveBeenCalledWith('data:x', null, 'application/dash+xml');
  p.on({detail: {code: 1001}});
  expect(errors).toEqual(['shaka 1001']);
  letGo();
  expect(p.destroy).toHaveBeenCalled();
  p.on({detail: {code: 7000}});
  expect(errors).toHaveLength(1);
});
