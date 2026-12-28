// Animated.View on the compositor (web/compositor.ts).
import React, {forwardRef, useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import * as RNW from 'react-native-web';
import {AnimatedParts, Driver, isNode, patchValue} from '../compositor';

patchValue(RNW.Animated.Value);

const hasNode = (t: Record<string, any>) => Object.keys(t).some(k => isNode(t[k]));

/** A style in its plain part and its animated opacity and transform; null
 *  when something else in it is animated. */
function split(style: any): {plain: any[]; parts: AnimatedParts} | null {
  const plain: any[] = [];
  const parts: AnimatedParts = {};
  let ok = true;
  const walk = (s: any) => {
    if (!s) {
      return;
    }
    if (Array.isArray(s)) {
      s.forEach(walk);
      return;
    }
    let rest: any = s;
    for (const k in s) {
      const v = s[k];
      const moves = k === 'transform' ? Array.isArray(v) && v.some(hasNode) : isNode(v);
      if (moves) {
        if (k !== 'opacity' && k !== 'transform') {
          ok = false;
        }
        rest = rest === s ? {...s} : rest;
        delete rest[k];
        (parts as any)[k] = v;
      } else if (k === 'opacity' || k === 'transform') {
        delete parts[k]; // a later plain one wins
      }
    }
    plain.push(rest);
  };
  walk(style);
  return ok ? {plain, parts} : null;
}

const still = (v: any) => (isNode(v) ? v.__getValue() : v);

export function animatedView(View: any, Fallback: any) {
  const Moving = forwardRef<any, any>(function CompositorView({style, ...props}, fwd) {
    const {plain, parts} = split(style) ?? {plain: [style], parts: {}};
    const el = useRef<HTMLElement | null>(null);
    const [driver] = useState(() => new Driver(() => el.current));
    const ref = useCallback(
      (n: any) => {
        el.current = n;
        if (typeof fwd === 'function') {
          fwd(n);
        } else if (fwd) {
          fwd.current = n;
        }
      },
      [fwd],
    );
    useLayoutEffect(() => driver.set(parts));
    useEffect(() => () => driver.drop(), [driver]);
    const now: any = {};
    if (parts.opacity !== undefined) {
      now.opacity = still(parts.opacity);
    }
    if (parts.transform) {
      now.transform = parts.transform.map(t => {
        const k = Object.keys(t)[0];
        return {[k]: still(t[k])};
      });
    }
    return <View {...props} ref={ref} style={[plain, now]} />;
  });
  const AnimatedView = forwardRef<any, any>(function AnimatedView(props, ref) {
    const [mine] = useState(() => split(props.style) !== null);
    return mine ? <Moving {...props} ref={ref} /> : <Fallback {...props} ref={ref} />;
  });
  return AnimatedView;
}
