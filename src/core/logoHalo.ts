// Which halo a title logo needs over what is really behind it. Port of
// mycelium's internal/logometa/halo.go (docs/pileus-contract.md, "Halo
// rule"); test/halo_cases.json is its table of cases, copied as it is.

import DEFS from '../gradients/defs.json';
import type {LogoMeta} from '../gen/media';
import {colors} from '../theme';

/** Luminance of what a third of the logo is drawn over: average, bright spots. */
export type Behind = [mean: number, high: number];

export interface Halo {
  kind: 'light' | 'dark';
  /** 0.20 to 1. */
  strength: number;
}

/**
 * The picture under the logo: the one `logoMeta.backdrop*` was measured on
 * ('own'), another one, or none at all.
 */
export type LogoPicture = 'own' | 'other' | 'none';

const CONTRAST = 2.5;
const LOST = 1.5;
const MIN_STRENGTH = 0.2;
const DARK_LUM = 0.075;
const LIGHT_SHARE = 0.6;
const COLORFUL = 64;
const COLOR_MAX = 0.25;
const PART_MIN = 0.08;
const OPAQUE_COVERAGE = 0.97;

/** Where the measured box starts and how wide it is, as shares of the screen. */
const LOGO_LEFT = 0.0292;
const LOGO_WIDTH = 0.273;
const COLS = 3;

/** Hardware modesto's flat background (Hero's lightBg, #181528). */
const LIGHT_UI_LUM = 0.0088;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** The server measured the contour: without it the older rule (logo.ts) decides. */
export const hasEdges = (m: LogoMeta | undefined | null): m is LogoMeta => m?.edges?.length === 3;

export function haloFor(m: LogoMeta, behind: Behind[]): Halo | null {
  if (!hasEdges(m) || m.coverage >= OPAQUE_COVERAGE) {
    return null;
  }
  const lost = (lum: number, b: number) => {
    const c = (Math.max(lum, b) + 0.05) / (Math.min(lum, b) + 0.05);
    return clamp01((CONTRAST - c) / (CONTRAST - LOST));
  };
  let strength = 0;
  let missing = 0;
  let dark = 0;
  m.edges.forEach((e, i) => {
    if (e.share < PART_MIN) {
      return;
    }
    let part = 0;
    for (const [lum, weight] of [
      [e.lumLow, 0.25],
      [e.lumMid, 0.5],
      [e.lumHigh, 0.25],
    ]) {
      const l = ((lost(lum, behind[i][0]) + lost(lum, behind[i][1])) / 2) * weight * (1 - e.outline);
      part += l;
      missing += l * e.share;
      if (lum < DARK_LUM) {
        dark += l * e.share;
      }
    }
    // The worst third decides: a word that vanishes at its end is not read.
    strength = Math.max(strength, part);
  });
  if (strength < MIN_STRENGTH) {
    return null;
  }
  strength = Math.round(strength * 100) / 100;
  if (dark < LIGHT_SHARE * missing) {
    return {kind: 'dark', strength};
  }
  const rgb = [(m.color >> 16) & 255, (m.color >> 8) & 255, m.color & 255];
  const coloured = Math.max(...rgb) - Math.min(...rgb) >= COLORFUL;
  return {kind: 'light', strength: coloured ? Math.min(strength, COLOR_MAX) : strength};
}

/** A luminance under a black gradient: opacities mix sRGB values, not light. */
export function under(lum: number, opacity: number): number {
  const v = (lum > 0.0031308 ? 1.055 * Math.pow(lum, 1 / 2.4) - 0.055 : lum * 12.92) * (1 - opacity);
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/** WCAG luminance of a #rrggbb colour. */
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map(c => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ramp(stops: number[][], t: number): number {
  const i = stops.findIndex(s => t <= s[0]);
  if (i <= 0) {
    return stops[i < 0 ? stops.length - 1 : 0][1];
  }
  const [[t0, a0], [t1, a1]] = [stops[i - 1], stops[i]];
  return a0 + ((a1 - a0) * (t - t0)) / (t1 - t0);
}

/** How wide the metadata scrim is, as a share of the screen (Hero's HeroScrims). */
export const META_SCRIM_W = 0.55;

/** Opacity of the hero's two black scrims at x (0 = left edge, 1 = right). */
export function heroScrimAt(x: number): number {
  const meta = x < META_SCRIM_W ? ramp(DEFS.heroMeta.stops, x / META_SCRIM_W) : 0;
  return 1 - (1 - ramp(DEFS.heroVignette.stops, x)) * (1 - meta);
}

/** What each third of a logo `width` wide (share of the screen) is drawn over. */
export function behindLogo(m: LogoMeta, width: number, picture: LogoPicture, light: boolean): Behind[] {
  return [0, 1, 2].map((i): Behind => {
    if (light) {
      return [LIGHT_UI_LUM, LIGHT_UI_LUM];
    }
    const x = LOGO_LEFT + (width * (i + 0.5)) / 3;
    // Nothing known of the picture: half of it black, half white.
    let mean = 0;
    let high = 1;
    if (picture === 'none') {
      mean = high = luminance(colors.bg);
    } else if (picture === 'own' && m.backdropMean.length === 2 * COLS && m.backdropHigh.length === 2 * COLS) {
      const c = Math.min(COLS - 1, Math.floor(((x - LOGO_LEFT) / LOGO_WIDTH) * COLS));
      mean = (m.backdropMean[c] + m.backdropMean[c + COLS]) / 2;
      high = Math.max(m.backdropHigh[c], m.backdropHigh[c + COLS]);
    }
    const a = heroScrimAt(x);
    return [under(mean, a), under(high, a)];
  });
}

export const haloOpacity = (h: Halo): number => 0.15 + 0.75 * h.strength;
