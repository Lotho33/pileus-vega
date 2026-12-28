// Read-only view of the profile preferences blob (ProfileResponse.
// preferences_json) — same schema as pileus-player's ProfilePrefs
// (lib/features/settings/data/profile_prefs.dart), so plugin/catalog order
// and visibility set on any other device apply here too:
//
// { "v": 1, "subtitles": {...},
//   "plugins": { "order": [...], "hiddenPlugins": [...],
//                "catalogs": { "<pluginId>": {"order": [...], "hidden": [...]} } } }

import {pluginAudioKind} from '../audio/track';
import type {CatalogDef, PluginInfo} from '../gen/media';

export interface PluginPrefs {
  order: string[];
  hidden: Set<string>;
  catalogs: Record<string, {order: string[]; hidden: Set<string>}>;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function parsePluginPrefs(json: string): PluginPrefs {
  const empty: PluginPrefs = {order: [], hidden: new Set(), catalogs: {}};
  if (!json) {
    return empty;
  }
  try {
    const p = JSON.parse(json)?.plugins;
    if (!p || typeof p !== 'object') {
      return empty;
    }
    const catalogs: PluginPrefs['catalogs'] = {};
    for (const [id, c] of Object.entries(p.catalogs ?? {})) {
      const cc = c as {order?: unknown; hidden?: unknown};
      catalogs[id] = {order: strings(cc.order), hidden: new Set(strings(cc.hidden))};
    }
    return {
      order: strings(p.order),
      hidden: new Set(strings(p.hiddenPlugins)),
      catalogs,
    };
  } catch {
    return empty;
  }
}

/** Stable sort by a saved id order; ids not in it keep their server order after. */
function sortByOrder<T>(items: T[], order: string[], id: (t: T) => string): T[] {
  if (!order.length) {
    return items;
  }
  const rank = new Map(order.map((o, i) => [o, i]));
  return items
    .map((t, i) => ({t, i, r: rank.get(id(t)) ?? order.length + i}))
    .sort((a, b) => a.r - b.r)
    .map(x => x.t);
}

export function applyPluginPrefs(plugins: PluginInfo[], prefs: PluginPrefs): PluginInfo[] {
  // By id first, as pileus-player's MediaRepository._orderPlugins:
  // mycelium's ListPlugins walks a Go map, so its own order changes on
  // every call — without a saved order the nav reshuffled itself, and
  // never matched the other apps.
  const byId = [...plugins].sort((a, b) => (a.pluginId < b.pluginId ? -1 : a.pluginId > b.pluginId ? 1 : 0));
  return sortByOrder(
    byId.filter(p => !prefs.hidden.has(p.pluginId)),
    prefs.order,
    p => p.pluginId,
  );
}

export function applyCatalogPrefs(pluginId: string, catalogs: CatalogDef[], prefs: PluginPrefs): CatalogDef[] {
  const c = prefs.catalogs[pluginId];
  if (!c) {
    return catalogs;
  }
  return sortByOrder(
    catalogs.filter(x => !c.hidden.has(x.id)),
    c.order,
    x => x.id,
  );
}

/** Same gate as home_view.dart's _isPluginReady. */
export function isPluginReady(p: PluginInfo): boolean {
  return (
    !p.needsConfig &&
    p.statusLabel !== 'syncing' &&
    p.statusLabel !== 'error' &&
    // Music and podcasts have a home of their own, whatever the catalogs.
    (p.catalogs.length > 0 || pluginAudioKind(p) !== null)
  );
}

/**
 * `json` with its plugins block replaced by `prefs`, every other key (the
 * subtitles block, blocks newer apps added) kept as is — ProfilePrefs.toJson
 * in pileus-player does the same with its _unknownBlocks.
 */
export function writePluginPrefs(json: string, prefs: PluginPrefs): string {
  let root: Record<string, unknown> = {};
  try {
    const parsed = json ? JSON.parse(json) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      root = parsed;
    }
  } catch {
    root = {};
  }
  const old = root.plugins && typeof root.plugins === 'object' ? (root.plugins as Record<string, unknown>) : {};
  const plugins: Record<string, unknown> = {...old};
  delete plugins.order;
  delete plugins.hiddenPlugins;
  delete plugins.catalogs;
  if (prefs.order.length) {
    plugins.order = prefs.order;
  }
  if (prefs.hidden.size) {
    plugins.hiddenPlugins = [...prefs.hidden];
  }
  const catalogs: Record<string, {order?: string[]; hidden?: string[]}> = {};
  for (const [id, c] of Object.entries(prefs.catalogs)) {
    const entry: {order?: string[]; hidden?: string[]} = {};
    if (c.order.length) {
      entry.order = c.order;
    }
    if (c.hidden.size) {
      entry.hidden = [...c.hidden];
    }
    if (entry.order || entry.hidden) {
      catalogs[id] = entry;
    }
  }
  if (Object.keys(catalogs).length) {
    plugins.catalogs = catalogs;
  }
  const out: Record<string, unknown> = {...root, v: 1};
  if (Object.keys(plugins).length) {
    out.plugins = plugins;
  } else {
    delete out.plugins;
  }
  return JSON.stringify(out);
}

// ── Subtitles block ({"subtitles": {fontSize, colorArgb, bgEnabled,
// bottomPadding}}), same keys and defaults as pileus-player's ProfilePrefs /
// SettingsRepository. Sizes are Flutter logical pixels, i.e. Vega dp.
//
// Per device AND profile, as pileus-player: each paired device keeps its
// own copy under "deviceSubtitles": {<deviceId>: {...}} in the profile's
// blob (a TV and a phone want different sizes). The profile-level
// "subtitles" block is only read, as the starting point for a device with
// no entry yet, and left as is for older app versions.

export interface SubtitleStyle {
  fontSize: number;
  /** 0xAARRGGBB, as Flutter's Color.toARGB32(). */
  colorArgb: number;
  bgEnabled: boolean;
  bottomPadding: number;
}

export const SUBTITLE_DEFAULTS: SubtitleStyle = {
  fontSize: 32,
  colorArgb: 0xffffffff,
  bgEnabled: true,
  bottomPadding: 80,
};
export const SUBTITLE_SIZE = {min: 16, max: 64, step: 2};
export const SUBTITLE_PADDING = {min: 0, max: 300, step: 10};
export const SUBTITLE_COLORS: {argb: number; label: string}[] = [
  {argb: 0xffffffff, label: 'Bianco'},
  {argb: 0xffffeb3b, label: 'Giallo'},
  {argb: 0xff80ff80, label: 'Verde'},
  {argb: 0xff80d8ff, label: 'Ciano'},
];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** This device's style: its own entry over the profile-level block over the defaults. */
export function parseSubtitleStyle(json: string, deviceId = ''): SubtitleStyle {
  let s: Record<string, unknown> = {};
  try {
    const root = json ? JSON.parse(json) : null;
    const shared = isObj(root?.subtitles) ? root.subtitles : {};
    const own = deviceId && isObj(root?.deviceSubtitles?.[deviceId]) ? root.deviceSubtitles[deviceId] : {};
    s = {...shared, ...own};
  } catch {
    s = {};
  }
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  // Whole pixels: the Flutter phone/desktop apps set these with a continuous
  // slider and store whatever it lands on (24.666…), which read as such here.
  return {
    fontSize: Math.round(num(s.fontSize, SUBTITLE_DEFAULTS.fontSize)),
    colorArgb: num(s.colorArgb, SUBTITLE_DEFAULTS.colorArgb) >>> 0,
    bgEnabled: typeof s.bgEnabled === 'boolean' ? s.bgEnabled : SUBTITLE_DEFAULTS.bgEnabled,
    bottomPadding: Math.round(num(s.bottomPadding, SUBTITLE_DEFAULTS.bottomPadding)),
  };
}

/**
 * `json` with this device's subtitle entry set to `style`, everything else
 * (the profile-level block, other devices' entries) untouched. No device id
 * (not paired): the profile-level block, as before.
 */
export function writeSubtitleStyle(json: string, style: SubtitleStyle, deviceId = ''): string {
  let root: Record<string, unknown> = {};
  try {
    const parsed = json ? JSON.parse(json) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      root = parsed;
    }
  } catch {
    root = {};
  }
  if (!deviceId) {
    return JSON.stringify({...root, v: 1, subtitles: {...style}});
  }
  const devices = isObj(root.deviceSubtitles) ? root.deviceSubtitles : {};
  return JSON.stringify({...root, v: 1, deviceSubtitles: {...devices, [deviceId]: {...style}}});
}

/** 0xAARRGGBB → rgba() for React Native. */
export function argbToCss(argb: number): string {
  const a = ((argb >>> 24) & 255) / 255;
  return `rgba(${(argb >>> 16) & 255},${(argb >>> 8) & 255},${argb & 255},${a.toFixed(3)})`;
}
