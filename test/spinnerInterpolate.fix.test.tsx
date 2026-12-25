// Regression (audit: "Spinner costruisce una interpolazione nuova a ogni render"):
// rotate = spin.interpolate({...}) sta nel corpo del render, quindi ogni re-render
// (la schermata che si aggiorna, un focus che cambia) allocava un nuovo nodo di
// interpolazione per lo stesso Animated.Value e lo ri-attivava sul driver nativo.
// SlideIn.tsx:35 e Motion.tsx lo evitano con useMemo.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {Spinner} from '../src/components/Spinner';

/** The rotate node the Spinner handed to its Animated.View. */
function rotate(r: TestRenderer.ReactTestRenderer): unknown {
  const host = r.root.findAll(x => x.props.collapsable === false && x.props.style?.transform)[0];
  const style = host?.props.style as {transform: Array<Record<string, unknown>>} | undefined;
  return style?.transform[0]?.rotate;
}

describe('un re-render non ricrea l’interpolazione dello Spinner', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;

  afterEach(() => {
    act(() => r?.unmount());
    r = null;
  });

  it('stesso nodo dopo un re-render', () => {
    act(() => {
      r = TestRenderer.create(<Spinner size="large" />);
    });
    const first = rotate(r!);
    expect(first).toBeDefined();
    act(() => {
      r!.update(<Spinner size="large" style={{flex: 1}} />);
    });
    expect(rotate(r!) === first).toBe(true);
  });
});