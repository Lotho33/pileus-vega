// D-pad focus for the web build. On Vega the platform moves focus between
// focusable views with the arrows; a browser only knows Tab. This does what
// Vega's engine does, on the DOM react-native-web renders:
//
//  - focusable = what RNW makes tabbable (Pressable, View focusable);
//  - an arrow picks the nearest focusable in that direction (Android's
//    FocusFinder rule: overlapping "beam" first, then 13·major² + minor²);
//  - TVFocusGuideView (web/shims/kepler.tsx) marks its box with data-*:
//    trapFocusUp/Down/Left/Right keeps focus inside it in that direction,
//    autoFocus sends focus entering it back to the child last focused there;
//  - nextFocusUp/Down/Left/Right and hasTVPreferredFocus are handled by the
//    Pressable/View shims (web/shims/react-native.tsx) through `nextFocus`.

export type Dir = 'up' | 'down' | 'left' | 'right';

const KEY_DIR: Record<number, Dir> = {37: 'left', 38: 'up', 39: 'right', 40: 'down'};

/** Explicit neighbours set by nextFocus* props, per element. */
export const nextFocus = new WeakMap<Element, Partial<Record<Dir, Element | null | undefined>>>();

/** autoFocus guides → the child last focused inside them. */
const remembered = new WeakMap<Element, HTMLElement>();

const TRAP_ATTR: Record<Dir, string> = {
  up: 'data-trap-up',
  down: 'data-trap-down',
  left: 'data-trap-left',
  right: 'data-trap-right',
};

function isVisible(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) {
    return false;
  }
  const s = getComputedStyle(el);
  return s.visibility !== 'hidden' && s.display !== 'none';
}

function focusables(scope: ParentNode = document): HTMLElement[] {
  const all = scope.querySelectorAll<HTMLElement>('[tabindex]');
  const out: HTMLElement[] = [];
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (
      el.tabIndex >= 0 &&
      el.getAttribute('aria-disabled') !== 'true' &&
      !el.closest('[data-asleep]') &&
      isVisible(el)
    ) {
      out.push(el);
    }
  }
  return out;
}

function isFocusable(el: Element | null | undefined): el is HTMLElement {
  return !!el && el instanceof HTMLElement && el.isConnected && el.tabIndex >= 0 && isVisible(el);
}

/** Innermost guide around `el` that traps `dir`, or null. */
function trappingGuide(el: Element, dir: Dir): Element | null {
  let n: Element | null = el.parentElement;
  while (n) {
    if (n.hasAttribute(TRAP_ATTR[dir])) {
      return n;
    }
    n = n.parentElement;
  }
  return null;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function inDirection(from: Box, to: Box, dir: Dir): boolean {
  // A small tolerance: RNW boxes often touch or overlap by a pixel.
  const e = 1;
  switch (dir) {
    case 'right':
      return to.left >= from.right - e || (to.left > from.left && to.right > from.right);
    case 'left':
      return to.right <= from.left + e || (to.right < from.right && to.left < from.left);
    case 'down':
      return to.top >= from.bottom - e || (to.top > from.top && to.bottom > from.bottom);
    case 'up':
      return to.bottom <= from.top + e || (to.bottom < from.bottom && to.top < from.top);
  }
}

function inBeam(from: Box, to: Box, dir: Dir): boolean {
  return dir === 'left' || dir === 'right'
    ? to.bottom > from.top && to.top < from.bottom
    : to.right > from.left && to.left < from.right;
}

function major(from: Box, to: Box, dir: Dir): number {
  switch (dir) {
    case 'right':
      return Math.max(0, to.left - from.right);
    case 'left':
      return Math.max(0, from.left - to.right);
    case 'down':
      return Math.max(0, to.top - from.bottom);
    case 'up':
      return Math.max(0, from.top - to.bottom);
  }
}

function minor(from: Box, to: Box, dir: Dir): number {
  return dir === 'left' || dir === 'right'
    ? Math.abs((from.top + from.bottom) / 2 - (to.top + to.bottom) / 2)
    : Math.abs((from.left + from.right) / 2 - (to.left + to.right) / 2);
}

export function findNext(cur: HTMLElement, dir: Dir): HTMLElement | null {
  const explicit = nextFocus.get(cur)?.[dir];
  if (isFocusable(explicit)) {
    return explicit;
  }
  const guide = trappingGuide(cur, dir);
  const from = cur.getBoundingClientRect();
  let bestBeam: HTMLElement | null = null;
  let bestBeamScore = Infinity;
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const el of focusables(guide ?? document)) {
    if (el === cur || el.contains(cur) || cur.contains(el)) {
      continue;
    }
    const to = el.getBoundingClientRect();
    if (!inDirection(from, to, dir)) {
      continue;
    }
    const ma = major(from, to, dir);
    const mi = minor(from, to, dir);
    if (inBeam(from, to, dir)) {
      const s = ma * 1e4 + mi;
      if (s < bestBeamScore) {
        bestBeamScore = s;
        bestBeam = el;
      }
    }
    const s = 13 * ma * ma + mi * mi;
    if (s < bestScore) {
      bestScore = s;
      best = el;
    }
  }
  // Android takes a beam candidate unless an off-beam one is wholly closer
  // along the direction; for rows of cards and menus "in the beam" is what
  // the eye expects.
  const pick = bestBeam ?? best;
  return pick ? enteringGuide(cur, pick) : null;
}

/** autoFocus: entering a guide goes to the child last focused in it. */
function enteringGuide(cur: HTMLElement, pick: HTMLElement): HTMLElement {
  let n: Element | null = pick.parentElement;
  let outer: HTMLElement = pick;
  while (n) {
    if (n.hasAttribute('data-autofocus') && !n.contains(cur)) {
      const last = remembered.get(n);
      if (isFocusable(last) && n.contains(last)) {
        outer = last;
      }
    }
    n = n.parentElement;
  }
  return outer;
}

/** Where focus goes when nothing is focused yet: top-left-most focusable. */
function firstFocusable(): HTMLElement | null {
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const el of focusables()) {
    const r = el.getBoundingClientRect();
    const s = r.top * 4 + r.left;
    if (s < bestScore) {
      bestScore = s;
      best = el;
    }
  }
  return best;
}

export function moveFocus(dir: Dir): boolean {
  const active = document.activeElement as HTMLElement | null;
  if (!isFocusable(active)) {
    const first = firstFocusable();
    first?.focus();
    return !!first;
  }
  const next = findNext(active, dir);
  if (next) {
    next.focus();
    return true;
  }
  return false;
}

let installed = false;

/**
 * focus() as Vega does it: a clipped box (overflow hidden) never scrolls by
 * itself to show what gets focus. The browser scrolls it anyway, and Chrome
 * 56 has no preventScroll, so the series page's 5-row episode window, which
 * already slides by translateY, moved twice from the 6th episode on: two or
 * three rows left at the top, the rest empty. Real scrollers (overflow auto
 * / scroll) still follow focus.
 */
function keepClippedBoxesStill(): void {
  const nativeFocus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (this: HTMLElement, opts?: FocusOptions) {
    const before: Array<[HTMLElement, number, number]> = [];
    for (let n = this.parentElement; n && n !== document.body; n = n.parentElement) {
      before.push([n, n.scrollTop, n.scrollLeft]);
    }
    nativeFocus.call(this, opts);
    for (let i = 0; i < before.length; i++) {
      const [n, top, left] = before[i];
      if (n.scrollTop === top && n.scrollLeft === left) {
        continue;
      }
      const cs = getComputedStyle(n);
      if (cs.overflowY === 'hidden' && n.scrollTop !== top) {
        n.scrollTop = top;
      }
      if (cs.overflowX === 'hidden' && n.scrollLeft !== left) {
        n.scrollLeft = left;
      }
    }
  };
}

export function installSpatialNavigation(): void {
  if (installed) {
    return;
  }
  installed = true;
  keepClippedBoxesStill();
  document.addEventListener(
    'keydown',
    e => {
      const dir = KEY_DIR[e.keyCode];
      if (!dir) {
        return;
      }
      // Arrows never scroll the page on their own: focus moves, and the
      // focused element is scrolled into view by the browser.
      e.preventDefault();
      moveFocus(dir);
    },
    true,
  );
  document.addEventListener(
    'focusin',
    e => {
      const t = e.target as HTMLElement;
      let n: Element | null = t.parentElement;
      while (n) {
        if (n.hasAttribute('data-autofocus')) {
          remembered.set(n, t);
        }
        n = n.parentElement;
      }
    },
    true,
  );
}
