// "autoplay" block of the profile preferences blob, synced with the other
// apps (same contract as pileus-player):
//
// "autoplay": {"skipIntroSec": n, "nextEpisodeSec": n}
//
// A block of its own, not keys of "playback": older Flutter versions rewrite
// that one with only the keys they know. A missing key is the factory
// behaviour, and so is any value not listed here.

/** Skips the opening/recap by itself after this many seconds. */
export type SkipIntroSec = -1 | 0 | 3 | 5 | 10;
/** Seconds of the "Prossimo episodio" countdown; null = factory, -1 = never by itself. */
export type NextEpisodeSec = null | 5 | 10 | 20 | 30 | -1;

export const SKIP_INTRO_OFF = -1;
export const NEXT_NEVER = -1;

export const SKIP_INTRO_OPTIONS: SkipIntroSec[] = [-1, 0, 3, 5, 10];
export const NEXT_EPISODE_OPTIONS: NextEpisodeSec[] = [null, 5, 10, 20, 30, -1];

export interface AutoplayPrefs {
  skipIntroSec: SkipIntroSec;
  nextEpisodeSec: NextEpisodeSec;
}

export const skipIntroLabel = (v: SkipIntroSec) => (v === -1 ? 'No' : v === 0 ? 'Subito' : `Dopo ${v} secondi`);
export const nextEpisodeLabel = (v: NextEpisodeSec) =>
  v === null ? 'Automatico' : v === NEXT_NEVER ? 'Mai da solo' : `Dopo ${v} secondi`;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function parseRoot(json: string): Record<string, unknown> {
  try {
    const root = json ? JSON.parse(json) : {};
    return isObj(root) ? root : {};
  } catch {
    return {};
  }
}

export function parseAutoplay(json: string): AutoplayPrefs {
  const root = parseRoot(json);
  const a = isObj(root.autoplay) ? root.autoplay : {};
  const skip = a.skipIntroSec as SkipIntroSec;
  const next = a.nextEpisodeSec as NextEpisodeSec;
  return {
    skipIntroSec: SKIP_INTRO_OPTIONS.includes(skip) ? skip : SKIP_INTRO_OFF,
    nextEpisodeSec: NEXT_EPISODE_OPTIONS.includes(next) ? next : null,
  };
}

/**
 * `json` with only the settings in `change` set, everything else (the other
 * setting, unknown keys and blocks) kept. The factory value removes its key.
 */
export function writeAutoplay(json: string, change: Partial<AutoplayPrefs>): string {
  const root = parseRoot(json);
  const autoplay: Record<string, unknown> = isObj(root.autoplay) ? {...root.autoplay} : {};
  if (change.skipIntroSec !== undefined) {
    autoplay.skipIntroSec = change.skipIntroSec;
    if (change.skipIntroSec === SKIP_INTRO_OFF) {
      delete autoplay.skipIntroSec;
    }
  }
  if (change.nextEpisodeSec !== undefined) {
    autoplay.nextEpisodeSec = change.nextEpisodeSec;
    if (change.nextEpisodeSec === null) {
      delete autoplay.nextEpisodeSec;
    }
  }
  const out: Record<string, unknown> = {...root, v: 1, autoplay};
  if (!Object.keys(autoplay).length) {
    delete out.autoplay;
  }
  return JSON.stringify(out);
}
