// The side menu's plugins by what they are for: the Video/Musica/Podcast
// pill at its top (home/PluginNav.tsx) and the list under it.

import {pluginAudioKind} from '../audio/track';
import type {IconName} from '../components/Icon';
import type {PluginInfo} from '../gen/media';

export type NavKind = 'video' | 'music' | 'podcast';

export const NAV_KINDS: {kind: NavKind; label: string; icon: IconName; em: number}[] = [
  // `em`: the word's width in DM Sans SemiBold, per unit of font size.
  {kind: 'video', label: 'Video', icon: 'movie', em: 2.82},
  {kind: 'music', label: 'Musica', icon: 'note', em: 3.45},
  {kind: 'podcast', label: 'Podcast', icon: 'mic', em: 3.95},
];

export const navKindOf = (p: PluginInfo | undefined): NavKind => (p && pluginAudioKind(p)) || 'video';

/** The kinds that have a plugin, in the pill's order. */
export function navKindsIn(plugins: PluginInfo[]): NavKind[] {
  const found = new Set(plugins.map(navKindOf));
  return NAV_KINDS.map(k => k.kind).filter(k => found.has(k));
}

export interface PillFit {
  /** Padding on each side of a segment, and between its icon and word. */
  pad: number;
  /** 0: no icons. */
  icon: number;
  font: number;
}

/**
 * What fits in `width` with every word whole: the space gives way first, then
 * the icons, and only text enlarged past both gets smaller. All in 1080p
 * pixels; `scale` is the system's text size.
 */
export function pillFit(kinds: NavKind[], width: number, scale: number): PillFit {
  const font = 24;
  const words = NAV_KINDS.filter(k => kinds.includes(k.kind)).reduce((n, k) => n + k.em, 0);
  const n = kinds.length;
  const room = (f: number) => width - words * f * scale;
  const icon = 26;
  for (const pad of [12, 8, 6]) {
    // Two sides, the icon and its gap.
    if (room(font) >= n * (2 * pad + icon + pad)) {
      return {pad, icon, font};
    }
  }
  const pad = 6;
  return {pad, icon: 0, font: Math.min(font, (width - n * 2 * pad) / (words * scale))};
}
