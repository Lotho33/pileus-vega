// 'react-native' on the web build: react-native-web, plus what the Samsung
// browser or a TV needs on top.
//
//  - Flex `gap`/`rowGap`/`columnGap`: RNW turns them into CSS gap, which the
//    2018 engine (about Chrome 56) ignores, and the whole UI is laid out with
//    them. View/Pressable/ScrollView/FlatList/Animated.View here put spacers
//    between the children instead (or, with flexWrap, a margin on each).
//  - TV focus props RNW drops: hasTVPreferredFocus (focus on mount) and
//    nextFocusUp/Down/Left/Right (handed to web/spatial.ts).
import React, {Children, forwardRef, useCallback, useEffect, useRef} from 'react';
import * as RNW from 'react-native-web';
import {nextFocus} from '../spatial';
import {animatedView} from './animated';
import {isLightText, isLightView, lightImg, LightText, lightView} from './light';

export * from 'react-native-web';

const {StyleSheet} = RNW;

// ── gap ──────────────────────────────────────────────────────────────────────

interface GapInfo {
  style: any;
  main: number;
  cross: number;
  row: boolean;
  wrap: boolean;
}

/** Whether a style (object, registered id, or nested arrays) sets a gap, without merging it. */
function hasGap(style: any): boolean {
  if (!style) {
    return false;
  }
  if (Array.isArray(style)) {
    for (let i = 0; i < style.length; i++) {
      if (hasGap(style[i])) {
        return true;
      }
    }
    return false;
  }
  if (typeof style !== 'object') {
    return false;
  }
  let known = gapMemo.get(style);
  if (known === undefined) {
    known = style.gap != null || style.rowGap != null || style.columnGap != null;
    gapMemo.set(style, known);
  }
  return known;
}

const gapMemo = new WeakMap<object, boolean>();

function splitGap(style: any, horizontalDefault = false): GapInfo | null {
  // Every View renders through here: the cheap scan first, the full
  // flatten only for the few styles that do have a gap.
  if (!hasGap(style)) {
    return null;
  }
  const flat = StyleSheet.flatten(style) as any;
  if (!flat || (flat.gap == null && flat.rowGap == null && flat.columnGap == null)) {
    return null;
  }
  const {gap, rowGap, columnGap, ...restStyle} = flat;
  const dir = flat.flexDirection ?? (horizontalDefault ? 'row' : 'column');
  const row = dir === 'row' || dir === 'row-reverse';
  const colG = Number(columnGap ?? gap ?? 0);
  const rowG = Number(rowGap ?? gap ?? 0);
  return {
    style: restStyle,
    main: row ? colG : rowG,
    cross: row ? rowG : colG,
    row,
    wrap: flat.flexWrap === 'wrap' || flat.flexWrap === 'wrap-reverse',
  };
}

/**
 * The children as the layout sees them: fragments opened up. Children.toArray
 * keeps a <>…</> as one item, and wrapping it (wrap mode) stacked its
 * contents in a column — the details page's chips passed as `actions={<>…</>}`.
 */
function flatChildren(children: React.ReactNode, prefix = ''): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  Children.toArray(children).forEach(c => {
    if (React.isValidElement(c) && c.type === React.Fragment) {
      out.push(...flatChildren((c.props as {children?: React.ReactNode}).children, `${prefix}${c.key ?? ''}/`));
    } else if (prefix && React.isValidElement(c)) {
      out.push(React.cloneElement(c, {key: `${prefix}${c.key ?? ''}`}));
    } else {
      out.push(c);
    }
  });
  return out;
}

function gapChildren(children: React.ReactNode, g: GapInfo): React.ReactNode {
  const items = flatChildren(children);
  if (items.length < 2 && !g.wrap) {
    return children;
  }
  if (g.wrap) {
    // Each item carries the gap after it, in both directions.
    return items.map((c, i) => (
      <View
        key={(c as any)?.key ?? `g${i}`}
        style={g.row ? {marginRight: g.main, marginBottom: g.cross} : {marginBottom: g.main, marginRight: g.cross}}>
        {c}
      </View>
    ));
  }
  const out: React.ReactNode[] = [];
  items.forEach((c, i) => {
    if (i > 0 && g.main > 0) {
      out.push(
        <View
          key={`__gap${i}`}
          pointerEvents="none"
          style={g.row ? {width: g.main, flexShrink: 0} : {height: g.main, flexShrink: 0}}
        />,
      );
    }
    out.push(c);
  });
  return out;
}

// ── TV focus props ───────────────────────────────────────────────────────────

const TV_PROPS = ['hasTVPreferredFocus', 'nextFocusUp', 'nextFocusDown', 'nextFocusLeft', 'nextFocusRight'];

function assignRef<T>(ref: React.Ref<T> | undefined, v: T | null) {
  if (typeof ref === 'function') {
    ref(v);
  } else if (ref) {
    (ref as React.MutableRefObject<T | null>).current = v;
  }
}

function asElement(v: unknown): Element | undefined {
  return v instanceof Element ? v : undefined;
}

function useTV(props: any, fwd: React.Ref<any>) {
  const local = useRef<any>(null);
  const setRef = useCallback(
    (n: any) => {
      local.current = n;
      assignRef(fwd, n);
    },
    [fwd],
  );
  const preferred = !!props.hasTVPreferredFocus;
  useEffect(() => {
    if (preferred) {
      local.current?.focus?.();
    }
  }, [preferred]);
  const {nextFocusUp: up, nextFocusDown: down, nextFocusLeft: left, nextFocusRight: right} = props;
  useEffect(() => {
    const n = local.current;
    if (!(n instanceof Element)) {
      return;
    }
    if (up || down || left || right) {
      nextFocus.set(n, {up: asElement(up), down: asElement(down), left: asElement(left), right: asElement(right)});
    } else {
      nextFocus.delete(n);
    }
  }, [up, down, left, right]);
  const rest: any = {};
  for (const k in props) {
    if (TV_PROPS.indexOf(k) < 0) {
      rest[k] = props[k];
    }
  }
  return {rest, setRef};
}

// ── components ───────────────────────────────────────────────────────────────
//
// Every View/Pressable of the app goes through here (hundreds per key press
// on the home), so the common case must cost nothing: no hooks, straight to
// react-native-web. Only an element that *has* TV focus props (by key, so the
// choice is stable for a given JSX site) goes through the hook version.

function hasTVProps(props: any): boolean {
  for (let i = 0; i < TV_PROPS.length; i++) {
    if (TV_PROPS[i] in props) {
      return true;
    }
  }
  return false;
}

function renderView(props: any, ref: any) {
  const g = splitGap(props.style);
  if (isLightView(props)) {
    return lightView(props, ref, g ? g.style : props.style, g ? gapChildren(props.children, g) : props.children);
  }
  if (g) {
    return (
      <RNW.View {...props} ref={ref} style={g.style}>
        {gapChildren(props.children, g)}
      </RNW.View>
    );
  }
  return <RNW.View {...props} ref={ref} />;
}

const TVView = forwardRef<any, any>((props, fwd) => {
  const {rest, setRef} = useTV(props, fwd);
  return renderView(rest, setRef);
});
TVView.displayName = 'TVView';

export const View = forwardRef<any, any>((props, fwd) =>
  hasTVProps(props) ? <TVView {...props} ref={fwd} /> : renderView(props, fwd),
) as unknown as typeof RNW.View;
(View as any).displayName = 'GapView';

// Long press from the remote. react-native-web leaves it out on purpose for
// keyboards (its key-up always calls onPress), so holding OK opened the item
// instead of its menu. For a Pressable with onLongPress, OK is timed here:
// released before DEFAULT_LONG_PRESS_MS → onPress, held past it → onLongPress
// (once; the remote's auto-repeated key-downs are ignored).
const DEFAULT_LONG_PRESS_MS = 500;
let held: {onPress?: (e: any) => void; fired: boolean; timer: ReturnType<typeof setTimeout>} | null = null;
const isOk = (e: any) => e.keyCode === 13 || e.key === 'Enter';
if (typeof document !== 'undefined') {
  document.addEventListener('keyup', e => {
    if (!held || !isOk(e)) {
      return;
    }
    const h = held;
    held = null;
    clearTimeout(h.timer);
    if (!h.fired) {
      h.onPress?.(e);
    }
  });
}

function withLongPress(props: any) {
  const {onLongPress, onPress, onKeyDown, delayLongPress} = props;
  return {
    ...props,
    onLongPress: undefined,
    // RNW's own keyboard press (its key-up) is handled above instead; a
    // click (pointer) still goes through.
    onPress: onPress && ((e: any) => e?.nativeEvent?.type !== 'keyup' && e?.type !== 'keyup' && onPress(e)),
    onKeyDown: (e: any) => {
      onKeyDown?.(e);
      if (!isOk(e.nativeEvent ?? e) || held || props.disabled) {
        return;
      }
      const h = {
        onPress,
        fired: false,
        timer: setTimeout(() => {
          h.fired = true;
          onLongPress(e);
        }, delayLongPress ?? DEFAULT_LONG_PRESS_MS),
      };
      held = h;
    },
  };
}

function renderPressable(props: any, ref: any) {
  if (props.onLongPress) {
    props = withLongPress(props);
  }
  // RNW's Pressable ignores `focusable` (tabIndex 0 unless disabled): the
  // side nav, kept mounted off-screen while closed with focusable={false},
  // took the focus on ← with nothing visible.
  if (props.focusable === false && props.tabIndex === undefined) {
    props = {...props, tabIndex: -1};
  }
  const {style, children} = props;
  // The gap is read from the idle state; Pressable styles here only change
  // colours and borders with focus, never the layout.
  const g = splitGap(typeof style === 'function' ? style({pressed: false, hovered: false, focused: false}) : style);
  if (!g) {
    return <RNW.Pressable {...props} ref={ref} />;
  }
  const st = typeof style === 'function' ? (s: any) => splitGap(style(s))?.style ?? style(s) : g.style;
  const ch = typeof children === 'function' ? (s: any) => gapChildren(children(s), g) : gapChildren(children, g);
  return (
    <RNW.Pressable {...props} ref={ref} style={st}>
      {ch}
    </RNW.Pressable>
  );
}

const TVPressable = forwardRef<any, any>((props, fwd) => {
  const {rest, setRef} = useTV(props, fwd);
  return renderPressable(rest, setRef);
});
TVPressable.displayName = 'TVPressable';

export const Pressable = forwardRef<any, any>((props, fwd) =>
  hasTVProps(props) ? <TVPressable {...props} ref={fwd} /> : renderPressable(props, fwd),
) as unknown as typeof RNW.Pressable;
(Pressable as any).displayName = 'GapPressable';

export const ScrollView = forwardRef<any, any>((props, fwd) => {
  const {rest, setRef} = useTV(props, fwd);
  const g = splitGap(rest.contentContainerStyle, !!rest.horizontal);
  if (!g) {
    return <RNW.ScrollView {...rest} ref={setRef} />;
  }
  return (
    <RNW.ScrollView {...rest} ref={setRef} contentContainerStyle={g.style}>
      {gapChildren(rest.children, g)}
    </RNW.ScrollView>
  );
}) as unknown as typeof RNW.ScrollView;

const FlatListBase: any = RNW.FlatList;

export const FlatList = forwardRef<any, any>((props, fwd) => {
  const g = splitGap(props.contentContainerStyle, !!props.horizontal);
  if (!g || props.ItemSeparatorComponent) {
    return <FlatListBase {...props} ref={fwd} contentContainerStyle={g ? g.style : props.contentContainerStyle} />;
  }
  const sep = g.row ? {width: g.main} : {height: g.main};
  return (
    <FlatListBase
      {...props}
      ref={fwd}
      contentContainerStyle={g.style}
      ItemSeparatorComponent={() => <RNW.View style={sep} />}
    />
  );
}) as unknown as typeof RNW.FlatList;

// Vega's Platform says 'kepler'; here it's the web, a TV one.
export const Platform = {...RNW.Platform, isTV: true, isTVOS: false} as unknown as typeof RNW.Platform;

// RNW throws here; on the web a host ref *is* the DOM node, which is what
// nextFocus* (web/spatial.ts) wants.
export function findNodeHandle(ref: unknown): any {
  if (ref == null) {
    return null;
  }
  return ref instanceof Element ? ref : (ref as any)?._nativeTag ?? null;
}

// Text with numberOfLines > 1: RNW clamps with -webkit-line-clamp plus
// `overflow: clip`, which Chrome 56 doesn't know (it came in Chrome 90), so
// nothing was cut and e.g. the hero's plot ran down over the carousel.
// `hidden` does the same job there.
const clip = StyleSheet.create({c: {overflow: 'hidden'}}).c;

export const Text = forwardRef<any, any>((props, ref) =>
  isLightText(props) ? (
    <LightText {...props} ref={ref} />
  ) : props.numberOfLines > 1 ? (
    <RNW.Text {...props} ref={ref} style={[props.style, clip]} />
  ) : (
    <RNW.Text {...props} ref={ref} />
  ),
) as unknown as typeof RNW.Text;
(Text as any).displayName = 'ClampText';

// Image: one <img> with object-fit. RNW's Image keeps an ImageLoader, its
// own load state, a background-image div and a hidden <img> per picture —
// about 0.8 ms per render on the 2018 TV, and every card has one or two.
// What the app uses: source (uri, require'd asset string), resizeMode,
// style, onLoad/onError, accessibilityLabel; Image.prefetch.
const FIT: Record<string, string> = {
  cover: 'cover',
  contain: 'contain',
  stretch: 'fill',
  center: 'none',
  repeat: 'none',
};
const imgBase = StyleSheet.create({
  i: {
    borderWidth: 0,
    borderStyle: 'solid',
    boxSizing: 'border-box',
    flexShrink: 0,
    minWidth: 0,
    minHeight: 0,
    position: 'relative',
    zIndex: 0,
  } as any,
}).i;
const fitStyles = StyleSheet.create(
  Object.fromEntries(Object.entries(FIT).map(([k, v]) => [k, {objectFit: v} as any])),
) as Record<string, any>;

function uriOf(source: any): string | undefined {
  if (!source) {
    return undefined;
  }
  if (typeof source === 'string') {
    return source;
  }
  if (Array.isArray(source)) {
    return uriOf(source[0]);
  }
  return source.uri ?? undefined;
}

const LightImage = forwardRef<any, any>((props, ref) => {
  const {source, resizeMode = 'cover', style, onLoad, onError, onLoadEnd, accessibilityLabel, ...rest} = props;
  // Native-only knobs with no <img> attribute.
  delete rest.fadeDuration;
  delete rest.defaultSource;
  delete rest.blurRadius;
  const flat = (StyleSheet.flatten(style) ?? {}) as any;
  // tintColor recolours the picture (the hero logo's halo copies): RNW's
  // Image does it with an SVG filter, an <img> can't.
  if (flat.tintColor != null) {
    return <RNW.Image {...props} ref={ref} />;
  }
  const uri = uriOf(source);
  // An absolutely placed <img> doesn't stretch between its insets the way a
  // <div> does: it keeps its natural size (hero logos came out huge, over
  // the metadata). Size it to the box the insets describe.
  const fill =
    flat.position === 'absolute'
      ? {
          width: flat.width ?? (flat.left != null && flat.right != null ? '100%' : undefined),
          height: flat.height ?? (flat.top != null && flat.bottom != null ? '100%' : undefined),
        }
      : null;
  if (!uri) {
    return RNW.unstable_createElement('div', {...rest, ref, style: [imgBase, style]});
  }
  const img = {
    src: uri,
    alt: accessibilityLabel ?? '',
    draggable: false,
    onLoad: (e: any) => {
      onLoad?.({nativeEvent: {source: {uri, width: e.target.naturalWidth, height: e.target.naturalHeight}}});
      onLoadEnd?.();
    },
    onError: () => {
      onError?.({nativeEvent: {error: `could not load ${uri}`}});
      onLoadEnd?.();
    },
  };
  const css = [imgBase, fitStyles[resizeMode] ?? fitStyles.cover, style, fill];
  for (const k in rest) {
    // Anything more than a picture: RNW knows its names for the DOM.
    if (k !== 'collapsable') {
      return RNW.unstable_createElement('img', {...rest, ...img, ref, style: css});
    }
  }
  return lightImg(ref, css, img);
});
LightImage.displayName = 'LightImage';

/**
 * Image.prefetch: RNW's keeps every prefetched picture in a table it never
 * clears (only abort() would), so each hero backdrop prefetched while
 * browsing stayed in memory, decoded, for the whole session. Here the
 * request is let go once it settles: the bytes stay in the HTTP cache for
 * the <img> that shows them.
 */
function prefetch(uri: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    let img: HTMLImageElement | null = new window.Image();
    const done = (ok: boolean) => {
      if (img) {
        img.onload = null;
        img.onerror = null;
        img = null;
      }
      if (ok) {
        resolve(true);
      } else {
        reject(new Error(`could not prefetch ${uri}`));
      }
    };
    img.onload = () => done(true);
    img.onerror = () => done(false);
    img.src = uri;
  });
}

export const Image = Object.assign(LightImage, {
  prefetch,
  getSize: RNW.Image.getSize,
  queryCache: RNW.Image.queryCache,
  resolveAssetSource: (s: any) => ({uri: uriOf(s)}),
}) as unknown as typeof RNW.Image;

const AnimatedView = animatedView(View, RNW.Animated.createAnimatedComponent(View as any));
const AnimatedImage = RNW.Animated.createAnimatedComponent(LightImage as any);
export const Animated = {...RNW.Animated, View: AnimatedView, Image: AnimatedImage} as typeof RNW.Animated;
