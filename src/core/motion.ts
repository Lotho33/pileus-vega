// Every animation of the app by name, so each can be switched off on its
// own. For now the switches are fixed here while we find which ones are
// worth keeping; later they become (device) settings. Hardware modesto
// (core/lowPower) turns them off, except the few in LOW_POWER_KEEP.

import {lowPowerUi} from './lowPower';

export type MotionFeature =
  /** A row's cards gliding on ←/→. */
  | 'carouselGlide'
  /** The focus zoom easing in and out (off: it snaps). */
  | 'focusZoom'
  /** A control's focused background and border fading in and out. */
  | 'focusTint'
  /** The hero's text (title/logo, meta, plot) easing in on a new title. */
  | 'heroMeta'
  /** Popups fading in and out. */
  | 'popups'
  /** A cover arriving late fades in. */
  | 'imageFade'
  /** A new row waits for its covers, then fades in. */
  | 'rowReveal'
  /** A details page fades in once whole. */
  | 'detailsReveal'
  /** The side menu sliding in and out. */
  | 'navSlide'
  /** The side menu's rows: the focus tint fading and the row growing. */
  | 'navItems'
  /** The menu's pill: the white sliding to the kind chosen, its list coming in. */
  | 'navKinds'
  /** The settings page fading in and out, and between its pages. */
  | 'settingsFade'
  /** Dialogs and the card menu coming in. */
  | 'dialogs'
  /** The quick search panel opening. */
  | 'quickSearch'
  /** The episode list gliding. */
  | 'episodeGlide'
  /** The season pills strip scrolling. */
  | 'pillsScroll'
  /** The player's controls, panels, prompts and dialogs fading in and out. */
  | 'player'
  /** A page inside a screen (settings, details' browse) sliding in. */
  | 'pageSwap'
  /** Full screens (search, my list, calendar) coming in and going. */
  | 'screens';

const ON: Record<MotionFeature, boolean> = {
  carouselGlide: true,
  focusZoom: true,
  focusTint: true,
  heroMeta: true,
  popups: true,
  imageFade: true,
  rowReveal: true,
  detailsReveal: true,
  navSlide: true,
  navItems: true,
  navKinds: true,
  settingsFade: true,
  dialogs: true,
  quickSearch: true,
  episodeGlide: true,
  pillsScroll: true,
  player: true,
  pageSwap: true,
  screens: true,
};

/**
 * Kept on with Hardware modesto too, as on Android TV's: the row gliding
 * when focus reaches its edge. Without it the whole row jumped by a card
 * at once. It is one transform on the strip, with no new layout and no new
 * cells while it moves.
 */
const LOW_POWER_KEEP: Partial<Record<MotionFeature, true>> = {
  carouselGlide: true,
};

/**
 * "Animazioni (BETA)" in Preferenze (devicePrefs): off by default on the
 * device while the animations are being tuned. Off works like Hardware
 * modesto: only LOW_POWER_KEEP stays. True until the prefs load, so tests
 * and the first frames keep today's behaviour.
 */
let animationsBeta = true;

/** Applies the device setting (devicePrefs calls this on load and save). */
export function applyAnimations(on: boolean) {
  animationsBeta = on;
}

/** Whether this animation runs now. */
export function motionOn(f: MotionFeature): boolean {
  return ON[f] && ((animationsBeta && !lowPowerUi()) || LOW_POWER_KEEP[f] === true);
}
