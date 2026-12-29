// Regression (audit): il pannello d'errore (`ErrorPanel`) era un `View` semplice,
// senza `TVFocusGuideView`: su TV i tasti ←/→/↑/↓ facevano uscire il focus dallo
// scrim e andavano sui controlli dietro il pannello (home, riga, player,
// navigazione), che un OK premiava mentre l'app era già in uno stato rotto.
// Tutti gli altri modali (ConfirmDialog, RemoteAccessDialog, ContextMenu,
// AvatarPicker) intrappolano invece il focus sulle quattro direzioni.

import React from 'react';
import TestRenderer, {act, ReactTestInstance} from 'react-test-renderer';

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}}), removeEventListener: () => {}}),
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

jest.mock('../src/core/focus', () => ({
  __esModule: true,
  focusSoon: () => () => {},
  requestFocus: () => false,
}));

import {ErrorPanel} from '../src/components/ErrorBoundary';
import {FocusButton} from '../src/components/FocusButton';

const TRAPS = ['trapFocusUp', 'trapFocusDown', 'trapFocusLeft', 'trapFocusRight'] as const;

function mount() {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<ErrorPanel message="boom" onClose={() => {}} />);
  });
  return r;
}

const isTrapping = (n: ReactTestInstance) => TRAPS.every(k => n.props[k] === true);

/** La prima guide con tutte e quattro le trap, salendo dall'ancestor. */
function trappingAncestorOf(instance: ReactTestInstance): ReactTestInstance | null {
  for (let n: ReactTestInstance | null = instance.parent; n; n = n.parent) {
    if (isTrapping(n)) {
      return n;
    }
  }
  return null;
}

test("il pannello d'errore tiene il focus dentro: una guide con le quattro trap contiene il pulsante", () => {
  const r = mount();
  const button = r.root.findByType(FocusButton);
  expect(trappingAncestorOf(button)).not.toBeNull();
  // Its animations would go on after the end of the test, and bring jest down.
  act(() => r.unmount());
});
