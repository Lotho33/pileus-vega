// A small ResizeObserver for the 2018 Samsung browser, which has none.
//
// react-native-web observes every view with an onLayout and only uses the
// callback as a "measure again" signal (it calls UIManager.measure itself),
// so all this needs to report is *which* elements changed size. The usual
// polyfill (@juggle/resize-observer) re-reads getComputedStyle for every
// observed element on every DOM change and animation frame: on the TV that
// was most of the scripting time while moving through the home.
//
// Here: offsetWidth/offsetHeight, checked at most every CHECK_MS after a DOM
// change (one MutationObserver for the document), after a window resize, and
// once right after observe().

const CHECK_MS = 100;

type Entry = {target: Element; contentRect: {width: number; height: number}};
type Callback = (entries: Entry[], observer: LightResizeObserver) => void;

const instances = new Set<LightResizeObserver>();
let timer: ReturnType<typeof setTimeout> | null = null;
let mo: MutationObserver | null = null;

function schedule(delay = CHECK_MS) {
  if (timer === null) {
    timer = setTimeout(runChecks, delay);
  }
}

function runChecks() {
  timer = null;
  instances.forEach(i => i.check());
}

function watchDocument() {
  if (mo || typeof MutationObserver === 'undefined') {
    return;
  }
  mo = new MutationObserver(() => schedule());
  mo.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style', 'class'],
    characterData: true,
  });
  window.addEventListener('resize', () => schedule(0));
}

export class LightResizeObserver {
  private sizes = new Map<Element, {w: number; h: number}>();

  constructor(private cb: Callback) {}

  observe(el: Element) {
    if (this.sizes.has(el)) {
      return;
    }
    // -1: the first check always reports, as ResizeObserver does on observe.
    this.sizes.set(el, {w: -1, h: -1});
    instances.add(this);
    watchDocument();
    schedule(0);
  }

  unobserve(el: Element) {
    this.sizes.delete(el);
    if (!this.sizes.size) {
      instances.delete(this);
    }
  }

  disconnect() {
    this.sizes.clear();
    instances.delete(this);
  }

  check() {
    const changed: Entry[] = [];
    this.sizes.forEach((old, el) => {
      const h = el as HTMLElement;
      const w = h.offsetWidth;
      const ht = h.offsetHeight;
      if (w !== old.w || ht !== old.h) {
        old.w = w;
        old.h = ht;
        changed.push({target: el, contentRect: {width: w, height: ht}});
      }
    });
    if (changed.length) {
      this.cb(changed, this);
    }
  }
}
