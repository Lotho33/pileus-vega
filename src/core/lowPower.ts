// "Hardware modesto" (pileus-player's lowPowerUi): the home and the cards
// without the decorations that cost the most on a slow TV — the hero
// logo's halo and the title's emboldening copies (four extra layers each),
// the backdrop's cross-fade and its vignette, the card's focus scale, the
// row title and skeleton animations — and smaller backdrops. Per device:
// 'auto' follows lowEnd.ts (on for 2018-2020 Samsung TVs), or forced.

import {useSyncExternalStore} from 'react';
import {detectLowEnd} from './lowEnd';

export type LowPowerSetting = 'auto' | 'on' | 'off';

let effective = detectLowEnd();
const listeners = new Set<() => void>();

/** Whether the UI runs light now (read at render time). */
export function lowPowerUi(): boolean {
  return effective;
}

/** Applies the device setting (devicePrefs calls this on load and save). */
export function applyLowPower(setting: LowPowerSetting) {
  const next = setting === 'on' ? true : setting === 'off' ? false : detectLowEnd();
  if (next !== effective) {
    effective = next;
    listeners.forEach(l => l());
  }
}

export function autoLowPower(): boolean {
  return detectLowEnd();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** lowPowerUi() that re-renders the component when the setting changes. */
export function useLowPower(): boolean {
  return useSyncExternalStore(subscribe, lowPowerUi);
}
