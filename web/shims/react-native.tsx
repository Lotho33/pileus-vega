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

function splitGap(style: any, horizontalDefault = false): GapInfo | null {
  if (!style) {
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

function gapChildren(children: React.ReactNode, g: GapInfo): React.ReactNode {
  const items = Children.toArray(children);
  if (items.length < 2 && !g.wrap) {
    return children;
  }
  if (g.wrap) {
    // Each item carries the gap after it, in both directions.
    return items.map((c, i) => (
      <RNW.View
        key={(c as any)?.key ?? `g${i}`}
        style={g.row ? {marginRight: g.main, marginBottom: g.cross} : {marginBottom: g.main, marginRight: g.cross}}>
        {c}
      </RNW.View>
    ));
  }
  const out: React.ReactNode[] = [];
  items.forEach((c, i) => {
    if (i > 0 && g.main > 0) {
      out.push(
        <RNW.View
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

function gapped(Base: any) {
  const C = forwardRef<any, any>((props, fwd) => {
    const {rest, setRef} = useTV(props, fwd);
    const g = splitGap(rest.style);
    if (g) {
      return <Base {...rest} ref={setRef} style={g.style}>{gapChildren(rest.children, g)}</Base>;
    }
    return <Base {...rest} ref={setRef} />;
  });
  C.displayName = Base.displayName || 'View';
  return C;
}

export const View = gapped(RNW.View) as unknown as typeof RNW.View;

export const Pressable = forwardRef<any, any>((props, fwd) => {
  const {rest, setRef} = useTV(props, fwd);
  const {style, children} = rest;
  // The gap is read from the idle state; Pressable styles here only change
  // colours and borders with focus, never the layout.
  const g = splitGap(typeof style === 'function' ? style({pressed: false, hovered: false, focused: false}) : style);
  if (!g) {
    return <RNW.Pressable {...rest} ref={setRef} />;
  }
  const st =
    typeof style === 'function' ? (s: any) => splitGap(style(s))?.style ?? style(s) : g.style;
  const ch =
    typeof children === 'function' ? (s: any) => gapChildren(children(s), g) : gapChildren(children, g);
  return (
    <RNW.Pressable {...rest} ref={setRef} style={st}>
      {ch}
    </RNW.Pressable>
  );
}) as unknown as typeof RNW.Pressable;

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

const AnimatedView = RNW.Animated.createAnimatedComponent(View as any);
export const Animated = {...RNW.Animated, View: AnimatedView} as typeof RNW.Animated;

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
