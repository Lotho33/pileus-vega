// The halo rule against mycelium's own table (halo_cases.json, copied from
// internal/logometa/testdata), and how the hero draws it.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {Image} from 'react-native';
import {behindLogo, Behind, haloFor, heroScrimAt, luminance, under} from '../src/core/logoHalo';
import {applyLowPower} from '../src/core/lowPower';
import {LogoMeta} from '../src/gen/media';
import {Hero} from '../src/home/Hero';
import {computeLayout} from '../src/home/layout';
import type {HeroItem} from '../src/home/model';

const cases = require('./halo_cases.json') as {
  halo: {
    name: string;
    coverage: number;
    color: number;
    edges: number[][];
    behind: Behind[];
    kind: string;
    strength: number;
  }[];
  under: [number, number, number][];
};
const edges = (rows: number[][]) =>
  rows.map(([lumLow, lumMid, lumHigh, share, outline]) => ({lumLow, lumMid, lumHigh, share, outline}));

test.each(cases.halo.map(c => [c.name, c] as const))('regola: %s', (_, c) => {
  const h = haloFor(LogoMeta.fromPartial({coverage: c.coverage, color: c.color, edges: edges(c.edges)}), c.behind);
  expect(h?.kind ?? '').toBe(c.kind);
  expect(Math.abs((h?.strength ?? 0) - c.strength)).toBeLessThanOrEqual(0.011);
});

test('sfumatura sull’immagine', () => {
  expect(cases.halo).toHaveLength(20);
  expect(cases.under).toHaveLength(20);
  cases.under.forEach(([lum, a, want]) => expect(Math.abs(under(lum, a) - want)).toBeLessThanOrEqual(0.0002));
  // heroVignette 0.67 and heroMeta 0.8 at the left edge; nothing past 60%.
  expect(heroScrimAt(0)).toBeCloseTo(1 - 0.33 * 0.2, 5);
  expect(heroScrimAt(0.7)).toBe(0);
  expect(luminance('#181528')).toBeCloseTo(0.0088, 3);
});

const all = (lum: number) => edges([0, 1, 2].map(() => [lum, lum, lum, 0.33, 0]));

test('che cosa c’è dietro: immagine misurata, ignota, assente, hardware modesto', () => {
  const m = LogoMeta.fromPartial({
    edges: all(0),
    backdropMean: [0, 0.2, 0.4, 0, 0.4, 0.6],
    backdropHigh: [0.1, 0.3, 0.5, 0.2, 0.9, 0.6],
  });
  // As wide as the measured box: a column each, the two rows averaged.
  const own = behindLogo(m, 0.273, 'own', false);
  const x = 0.0292 + 0.273 / 2;
  expect(own[1][0]).toBeCloseTo(under(0.3, heroScrimAt(x)), 6);
  expect(own[1][1]).toBeCloseTo(under(0.9, heroScrimAt(x)), 6);
  // Another picture, or not measured: half black, half white.
  const unknown = behindLogo(m, 0.273, 'other', false);
  expect(unknown[1]).toEqual([0, under(1, heroScrimAt(x))]);
  expect(behindLogo(LogoMeta.fromPartial({edges: all(0)}), 0.273, 'own', false)).toEqual(unknown);
  const none = behindLogo(m, 0.273, 'none', false)[1];
  expect(none[0]).toBe(none[1]);
  expect(behindLogo(m, 0.273, 'own', true)[0]).toEqual([0.0088, 0.0088]);
});

const item = (over: Partial<HeroItem>): HeroItem => ({
  key: 'k',
  title: 'Titolo',
  logo: 'https://x.test/logo.png',
  logoPicture: 'own',
  year: 0,
  rating: 0,
  genres: [],
  plot: '',
  background: '',
  ...over,
});
const L = computeLayout(1920, 1080);
const logos = (r: TestRenderer.ReactTestRenderer) =>
  r.root.findAllByType(Image).filter(i => /logo\.png/.test(i.props.source?.uri ?? ''));
const plates = (r: TestRenderer.ReactTestRenderer) =>
  r.root
    .findAllByType(Image)
    .filter(i => i.props.resizeMode === 'stretch' && i.props.fadeDuration === 0 && i.props.style?.[2]?.opacity);

describe.each([
  ['normale', 'off'],
  ['modesto', 'on'],
] as const)('disegno, hardware %s', (_, low) => {
  beforeAll(() => applyLowPower(low));
  afterAll(() => applyLowPower('auto'));
  const black = LogoMeta.fromPartial({width: 300, height: 100, coverage: 0.3, edges: all(0)});
  const white = LogoMeta.fromPartial({width: 300, height: 100, coverage: 0.3, edges: all(1)});
  const mount = (i: HeroItem) => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<Hero item={i} L={L} />);
    });
    return r;
  };

  test('una sola sfumatura, pronta prima del logo; misure tardive non la toccano', () => {
    const r = mount(item({logoMeta: black}));
    expect(plates(r)).toHaveLength(1);
    act(() => logos(r)[0].props.onLoad());
    expect(logos(r)).toHaveLength(1);
    const opacity = plates(r)[0].props.style[2].opacity;
    expect(opacity).toBeCloseTo(low === 'on' ? 0.9 : opacity, 5);
    act(() => r.update(<Hero item={item({logoMeta: white})} L={L} />));
    expect(plates(r)[0].props.style[2].opacity).toBe(opacity);
    act(() => r.unmount());
  });

  test('un logo che si legge non ha niente dietro', () => {
    const r = mount(item({logoMeta: white}));
    act(() => logos(r)[0].props.onLoad());
    expect(plates(r)).toHaveLength(0);
    expect(logos(r)).toHaveLength(1);
    act(() => r.unmount());
  });

  test('server senza «edges», o scheda live: come prima', () => {
    for (const i of [
      item({logoMeta: LogoMeta.fromPartial({width: 300, height: 100, coverage: 0.5})}),
      item({logoMeta: black, logoPicture: undefined}),
    ]) {
      const r = mount(i);
      act(() => logos(r)[0].props.onLoad());
      expect(plates(r)).toHaveLength(0);
      expect(logos(r)).toHaveLength(low === 'on' ? 1 : 5);
      act(() => r.unmount());
    }
  });
});
