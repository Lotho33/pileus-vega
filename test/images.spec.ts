import {PixelRatio} from 'react-native';
import {backdropSrc, imgProxy, imgWidthStep, isMyceliumImage, posterSrc, setImageProxyBase} from '../src/core/images';
import {applyLowPower} from '../src/core/lowPower';

jest.spyOn(PixelRatio, 'get').mockReturnValue(2);

describe('images', () => {
  beforeEach(() => setImageProxyBase('http://10.0.0.204:8000/'));

  test('/img takes the URL as base64url without padding, like image_sizing.dart', () => {
    // base64Url.encode(utf8.encode(u)).replaceAll('=', '') in Dart.
    expect(imgProxy('https://example.com/a b/é?x=1', 0)).toBe(
      'http://10.0.0.204:8000/img?u=aHR0cHM6Ly9leGFtcGxlLmNvbS9hIGIvw6k_eD0x',
    );
  });

  test('/img is asked for the ladder width covering the image, none past it', () => {
    expect([1, 160, 161, 300, 720, 1000, 1280].map(imgWidthStep)).toEqual([160, 160, 240, 360, 720, 1280, 1280]);
    expect(imgWidthStep(1281)).toBe(0);
    expect(imgWidthStep(0)).toBe(0);
    const up = 'https://x.org/p.jpg';
    // 200 dp at density 2 = 400 px → 480.
    expect(posterSrc(up, 200, true)).toMatch(/\/img\?u=[\w-]+&w=480$/);
    // A 1920 dp backdrop stops at 1280 px: the top of the ladder.
    expect(backdropSrc(up, 1920, true)).toMatch(/&w=1280$/);
    // Hardware modesto: 780 px → 960.
    applyLowPower('on');
    try {
      expect(backdropSrc(up, 1920, true)).toMatch(/&w=960$/);
    } finally {
      applyLowPower('off');
    }
  });

  test('home cards go through the proxy, detail pages load directly', () => {
    const up = 'https://commons.wikimedia.org/wiki/Special:FilePath/Poster.jpg';
    expect(posterSrc(up, 200, true)).toMatch(/^http:\/\/10\.0\.0\.204:8000\/img\?u=/);
    expect(posterSrc(up, 200)).toBe(up);
  });

  test('TMDB picks its own size and never goes through the proxy', () => {
    const up = 'https://image.tmdb.org/t/p/original/abc.jpg';
    expect(posterSrc(up, 120, true)).toBe('https://image.tmdb.org/t/p/w342/abc.jpg');
    expect(backdropSrc(up, 960, true)).toBe('https://image.tmdb.org/t/p/w1280/abc.jpg');
  });

  test('"Hardware modesto" stops full-screen backdrops at w780', () => {
    const up = 'https://image.tmdb.org/t/p/original/abc.jpg';
    applyLowPower('on');
    try {
      expect(backdropSrc(up, 960, true)).toBe('https://image.tmdb.org/t/p/w780/abc.jpg');
    } finally {
      applyLowPower('off');
    }
    expect(backdropSrc(up, 960, true)).toBe('https://image.tmdb.org/t/p/w1280/abc.jpg');
  });

  test('Jellyfin is asked for the width', () => {
    const up = 'http://jf.lan/Items/0123456789abcdef0123456789abcdef/Images/Primary';
    expect(posterSrc(up, 150)).toBe(`${up}?maxWidth=360`);
    expect(posterSrc(`${up}?maxWidth=100`, 150)).toBe(`${up}?maxWidth=100`);
  });

  test('SVG and data: URLs are left alone', () => {
    expect(posterSrc('https://x.org/logo.svg', 100, true)).toBe('https://x.org/logo.svg');
    expect(posterSrc('data:image/png;base64,AAAA', 100, true)).toBe('data:image/png;base64,AAAA');
  });

  test('no server yet: the upstream URL', () => {
    setImageProxyBase('');
    expect(posterSrc('https://x.org/p.jpg', 100, true)).toBe('https://x.org/p.jpg');
  });

  test('a mycelium image under another base is left as it is', () => {
    const versus = 'https://media.example/img/versus?h=aA&a=bB';
    expect(imgProxy(versus, 300)).toBeNull();
    expect(posterSrc(versus, 150, true)).toBe(versus);
    expect(posterSrc('http://other:8000/img?u=aHR0cA', 150, true)).toBe('http://other:8000/img?u=aHR0cA');
  });

  test('only the /img endpoints count as mycelium images', () => {
    expect(isMyceliumImage('https://site.example/img/versus?h=a&a=b')).toBe(true);
    expect(isMyceliumImage('https://site.example/img?u=abc')).toBe(true);
    expect(isMyceliumImage('https://site.example/img/poster.jpg')).toBe(false);
    expect(isMyceliumImage('https://site.example/img')).toBe(false);
    expect(isMyceliumImage('https://site.example/x?next=/img/versus')).toBe(false);
  });
});
