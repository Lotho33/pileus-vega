// Video quality labels and the bandwidth the player starts from.
//
// Labels: a stream's picture height alone gave odd numbers for anything not
// exactly 16:9 — a 1920×800 film read "800p", a 1916×1036 one "1036p". The
// label is the standard tier the picture belongs to, from whichever of width
// and height is the larger at 16:9; variants of the same tier are one entry.
//
// Start: Shaka assumes 1 Mbps until it has measured something (and may read
// the system's network estimate), so every video opened at the lowest
// quality and climbed only after several seconds. A 10 Mbps floor still
// opened most films one tier down (a 1080p variant often declares more). It
// now starts high enough for the best variant the cap allows — as on Android
// TV — and the segments' real throughput takes it down from there if the
// network can't keep up. (What really kept Vega low was ABR having a single
// variant to choose from: adaptationSet.ts.)
//
// "Can't keep up" is hard to see from here: mycelium's pre-buffer and warm
// cache answer from the LAN, so the measured throughput is the LAN's and ABR
// stays on top even on a slow CDN node, then buffers after every seek. The
// server measures the real CDN speed and says which variant it carries
// (upstream.ts): that cap is in place before the load when the server
// already knows, so playback opens on the recommended variant rather than
// the top one, and it follows the measure while playing.

import AsyncStorage from '@amazon-devices/react-native-async-storage__async-storage';

export const TIERS = [2160, 1440, 1080, 720, 576, 480, 360, 240, 144];

/** The standard tier (e.g. 1080) of a width×height picture. */
export function qualityTier(width: number, height: number): number {
  const effective = Math.max(height, Math.round((width * 9) / 16));
  // Nearest tier; a little above one (1088, 1104) still counts as it.
  let best = TIERS[0];
  for (const t of TIERS) {
    if (Math.abs(t - effective) < Math.abs(best - effective)) {
      best = t;
    }
  }
  return best;
}

export const tierLabel = (tier: number) => (tier === 2160 ? '4K' : `${tier}p`);

/** The "Qualità video massima" cap as Shaka restrictions (a 16:9 box). */
export function capRestrictions(maxHeight: number): {maxHeight: number; maxWidth: number} {
  return maxHeight > 0
    ? {maxHeight, maxWidth: Math.round((maxHeight * 16) / 9)}
    : {maxHeight: Infinity, maxWidth: Infinity};
}

/**
 * ABR's restrictions: the "Qualità video massima" box, tightened to the
 * variant height mycelium measured the CDN can carry (0 = no measure). Only
 * the automatic choice: a quality picked by hand isn't touched.
 */
export function abrRestrictions(
  prefsMaxHeight: number,
  upstreamMaxHeight: number,
): {maxHeight: number; maxWidth: number} {
  const r = capRestrictions(prefsMaxHeight);
  return upstreamMaxHeight > 0 ? {...r, maxHeight: Math.min(r.maxHeight, upstreamMaxHeight)} : r;
}

const KEY = 'pileus.bandwidth.v1';
/** Above any 1080p/4K variant's declared peak: open at the best quality. */
export const DEFAULT_START_BPS = 50e6;
const MIN_BPS = 1.5e6;
const MAX_BPS = 200e6;

let remembered = 0;
let loaded = false;

export async function startBandwidth(): Promise<number> {
  if (!loaded) {
    loaded = true;
    try {
      remembered = Number(await AsyncStorage.getItem(KEY)) || 0;
    } catch {
      remembered = 0;
    }
  }
  // Never below the default: a low reading (one slow segment, a cold proxy
  // cache) made every next video start at 720p or lower.
  return Math.max(remembered, DEFAULT_START_BPS);
}

/** Throughput Shaka measured during a playback (bits/s). */
export function rememberBandwidth(bps: number) {
  if (!Number.isFinite(bps) || bps <= 0) {
    return;
  }
  remembered = Math.min(MAX_BPS, Math.max(MIN_BPS, Math.round(bps)));
  loaded = true;
  AsyncStorage.setItem(KEY, String(remembered)).catch(() => {});
}
