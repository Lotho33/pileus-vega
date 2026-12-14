// The Samsung remote on the web build: key codes → the TV events Vega's
// useTVEventHandler delivers ({eventType, eventKeyAction: 0 down / 1 up}),
// and Back → the useKeplerBackHandler stack (web/shims/kepler.tsx).
//
// Tizen sends the arrows/OK as the usual DOM key codes; Back and the media
// keys have their own (10009, 415…), and media keys reach the app only once
// registered with tizen.tvinputdevice. A PC keyboard works too (Escape /
// Backspace = Back, Space = ⏯) for testing in a desktop browser.

export interface TVEvent {
  eventType: string;
  eventKeyAction: number;
  /** Not on Vega: the DOM key code, for debugging. */
  keyCode?: number;
}

const KEYS: Record<number, string> = {
  37: 'left',
  38: 'up',
  39: 'right',
  40: 'down',
  13: 'select',
  32: 'playpause',
  10009: 'back',
  27: 'back',
  8: 'back',
  10252: 'playpause',
  415: 'play',
  19: 'pause',
  413: 'stop',
  417: 'fastforward',
  412: 'rewind',
  10232: 'skip_backward',
  10233: 'skip_forward',
  457: 'info',
  10135: 'menu',
};

/** Media and extra keys Tizen only sends after registerKey. */
const REGISTER = [
  'MediaPlayPause',
  'MediaPlay',
  'MediaPause',
  'MediaStop',
  'MediaFastForward',
  'MediaRewind',
  'MediaTrackPrevious',
  'MediaTrackNext',
  'Info',
];

type Listener = (e: TVEvent) => void;
const listeners = new Set<Listener>();

export function addTVEventListener(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Back handlers, newest first wins (like BackHandler on Android/Vega). */
type BackFn = () => boolean | null | undefined;
const backStack: BackFn[] = [];

export function addBackHandler(fn: BackFn): () => void {
  backStack.push(fn);
  return () => {
    const i = backStack.lastIndexOf(fn);
    if (i >= 0) {
      backStack.splice(i, 1);
    }
  };
}

export function exitApp(): void {
  const t = (globalThis as any).tizen;
  try {
    t?.application?.getCurrentApplication()?.exit();
  } catch {
    window.close();
  }
}

function runBack(): void {
  for (let i = backStack.length - 1; i >= 0; i--) {
    try {
      if (backStack[i]()) {
        return;
      }
    } catch (err) {
      console.error('back handler', err);
    }
  }
  // Nobody took it: the app's root (Vega: the system closes the app).
  exitApp();
}

function emit(e: TVEvent): void {
  for (const l of Array.from(listeners)) {
    try {
      l(e);
    } catch (err) {
      console.error('tv event handler', err);
    }
  }
}

let installed = false;

export function installRemoteKeys(): void {
  if (installed) {
    return;
  }
  installed = true;
  const t = (globalThis as any).tizen;
  for (const k of REGISTER) {
    try {
      t?.tvinputdevice?.registerKey(k);
    } catch {
      // Not every model has every key.
    }
  }
  // Bubble phase: spatial navigation (capture) has moved focus first, as on
  // Vega where the focus engine runs before the JS event arrives.
  document.addEventListener('keydown', e => {
    seen.add(e);
    onKeyDown(e);
  });
  // A focused Pressable stops OK's key-down (react-native-web's press
  // responder), so it never bubbles up here; on Vega every key reaches the
  // TV event handlers. Those still get it, right after the press began: the
  // long-press menu waits for a fresh OK to arm its rows, and without this
  // its first row ignored a quick second press.
  window.addEventListener(
    'keydown',
    e => {
      if (tooSoon(e)) {
        // Seen by nobody: not spatial navigation, React or the handlers.
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
      setTimeout(() => {
        if (!seen.has(e)) {
          onKeyDown(e);
        }
      }, 0);
    },
    true,
  );
  document.addEventListener('keyup', e => {
    held.delete(e.keyCode);
    const type = KEYS[e.keyCode];
    if (type) {
      emit({eventType: type, eventKeyAction: 1, keyCode: e.keyCode});
    }
  });
}

const seen = new WeakSet<KeyboardEvent>();

// A held arrow moves focus at Vega's pace: its remote repeats every ~200 ms,
// a Samsung remote much faster, and every repeat was a step, so rows and
// cards flew past. Repeats in between are dropped.
const ARROWS = new Set([37, 38, 39, 40]);
const HOLD_STEP_MS = 200;
const held = new Map<number, number>();

function tooSoon(e: KeyboardEvent): boolean {
  if (!ARROWS.has(e.keyCode)) {
    return false;
  }
  const now = Date.now();
  const last = held.get(e.keyCode);
  // Still held (no key-up since the last step) and too early for the next.
  if (last !== undefined && now - last < HOLD_STEP_MS) {
    return true;
  }
  held.set(e.keyCode, now);
  return false;
}

function onKeyDown(e: KeyboardEvent): void {
  const type = KEYS[e.keyCode];
  if (!type) {
    return;
  }
  // Backspace/Space inside a text field stay text.
  const tag = (e.target as HTMLElement | null)?.tagName;
  if ((e.keyCode === 8 || e.keyCode === 32) && (tag === 'INPUT' || tag === 'TEXTAREA')) {
    return;
  }
  if (type === 'back' || type === 'playpause') {
    e.preventDefault();
  }
  emit({eventType: type, eventKeyAction: 0, keyCode: e.keyCode});
  if (type === 'back' && !e.repeat) {
    runBack();
  }
}
