// "Margine schermo": many TVs crop the outer few percent of the HDMI picture
// (overscan), and nothing in the signal tells the app how much — the stick
// sends the same frame either way. So the whole interface can be drawn a
// little smaller, centred, with the edges left black: pileus-player's
// overscan setting, the same idea.
//
// 'auto' = 2.5% a side when the output is 4K (on 2160p many TVs crop by
// default; that is where Vega users saw the edges cut), nothing at 1080p.
// Otherwise a fixed 0–5% a side. Device-level, applied at once (a scale of
// the app's root view, so nothing re-lays out).

import AsyncStorage from '@amazon-devices/react-native-async-storage__async-storage';
import {useSyncExternalStore} from 'react';
import {Dimensions, PixelRatio} from 'react-native';

export type InsetSetting = 'auto' | number;

export const INSET_OPTIONS: InsetSetting[] = ['auto', 0, 1, 2, 3, 4, 5];
const AUTO_4K = 2.5;
const KEY = 'pileus.screenInset.v1';

/** Height of the picture the stick sends, in physical pixels. */
function outputHeight(): number {
  const s = Dimensions.get('screen');
  return Math.round(s.height * PixelRatio.get());
}

/** What 'auto' means on this device, in % a side. */
export function autoInset(): number {
  return outputHeight() >= 2000 ? AUTO_4K : 0;
}

let setting: InsetSetting = 'auto';
let percent = autoInset();
const listeners = new Set<() => void>();

function sanitize(v: unknown): InsetSetting {
  return typeof v === 'number' && INSET_OPTIONS.includes(v) ? v : 'auto';
}

function apply(next: InsetSetting) {
  setting = next;
  const p = next === 'auto' ? autoInset() : next;
  if (p !== percent) {
    percent = p;
    listeners.forEach(l => l());
  }
}

/** Reads the stored choice (start-up; the root shows 'auto' until then). */
export async function loadScreenInset(): Promise<void> {
  try {
    apply(sanitize(JSON.parse((await AsyncStorage.getItem(KEY)) ?? '"auto"')));
  } catch {
    apply('auto');
  }
}

export function screenInsetSetting(): InsetSetting {
  return setting;
}

export async function saveScreenInset(next: InsetSetting): Promise<void> {
  apply(sanitize(next));
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(setting));
  } catch {
    // Kept for this run anyway.
  }
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** % a side the interface is inset by now (re-renders on change). */
export function useScreenInset(): number {
  return useSyncExternalStore(subscribe, () => percent);
}

export function insetLabel(v: InsetSetting): string {
  const pct = (n: number) => `${String(n).replace('.', ',')}%`;
  return v === 'auto' ? `Automatico (${pct(autoInset())})` : pct(v);
}
