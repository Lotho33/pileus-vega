// Regression (audit: "FadeIn ricrea le interpolazioni a ogni render"):
// FadeIn chiama t.interpolate() per translateX/translateY/scale/opacity nel
// corpo del render, e Presence fa lo stesso per l'opacity. Ogni re-render del
// pannello (un ←/→ sotto, la riga che si aggiorna) allocava quindi nuovi nodi
// di interpolazione sul driver nativo, per valori che non sono cambiati:
// SlideIn.tsx:34 lo fa già con useMemo.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {View} from 'react-native';
import {FadeIn, Presence} from '../src/components/Motion';

/** The interpolation node FadeIn handed to its Animated.View. */
function fadeX(r: TestRenderer.ReactTestRenderer): unknown {
  const host = r.root.findAll(x => x.props.collapsable === false && Array.isArray(x.props.style))[0];
  const style = host?.props.style[1] as {transform: Array<Record<string, unknown>>} | undefined;
  return style?.transform[0]?.translateX;
}

/** The opacity node Presence put on its Animated.View. */
function presenceOpacity(r: TestRenderer.ReactTestRenderer): unknown {
  const host = r.root.findAll(x => x.props.collapsable === false && typeof x.props.style === 'object')[0];
  return (host?.props.style as {opacity?: unknown} | undefined)?.opacity;
}

describe('un re-render non ricrea le interpolazioni del motion', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;

  afterEach(() => {
    act(() => r?.unmount());
    r = null;
  });

  it('FadeIn', () => {
    act(() => {
      r = TestRenderer.create(
        <FadeIn dx={10} scaleFrom={0.97} feature="quickSearch">
          <View />
        </FadeIn>,
      );
    });
    const first = fadeX(r!);
    expect(first).toBeDefined();
    // Un re-render con gli stessi valori: lo stesso nodo, non uno nuovo.
    act(() => {
      r!.update(
        <FadeIn dx={10} scaleFrom={0.97} feature="quickSearch">
          <View />
        </FadeIn>,
      );
    });
    expect(fadeX(r!) === first).toBe(true);
  });

  it('Presence', () => {
    act(() => {
      r = TestRenderer.create(
        <Presence>
          <View />
        </Presence>,
      );
    });
    const first = presenceOpacity(r!);
    expect(first).toBeDefined();
    act(() => {
      r!.update(
        <Presence>
          <View />
        </Presence>,
      );
    });
    expect(presenceOpacity(r!) === first).toBe(true);
  });
});
