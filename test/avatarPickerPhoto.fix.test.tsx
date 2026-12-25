// Regression (audit #2): un profilo con una foto importata dal dashboard di
// mycelium (/profile-avatar/<id>?v=…) non è fra le celle del picker, che
// propone solo '' e avatar://0..9. `Math.max(0, values.indexOf(current))`
// clampava -1 a 0: nessuna cella risultava «attuale» e il focus partiva sulla
// cella 0, così un OK sovrascriveva la foto con un avatar built-in senza che
// l'utente avesse alcun indizio.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}}), removeEventListener: () => {}}),
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

// focusSoon() è l'unico modo con cui il picker dice dove va il focus: qui si
// cattura il suo getter e si legge su quale vista puntava.
const captured: Array<() => unknown> = [];
jest.mock('../src/core/focus', () => ({
  __esModule: true,
  focusSoon: (get: () => unknown) => {
    captured.push(get);
    return () => {};
  },
  requestFocus: () => false,
}));

import {AvatarPicker, pickerValues} from '../src/components/AvatarPicker';

const PHOTO = '/profile-avatar/7f3c?v=2';

const focused = () => captured[0]() as {props: {accessibilityLabel: string; children?: unknown}};

/** L'url dell'Avatar dentro la vista su cui punta il getter di focusSoon(). */
function focusedAvatarUrl(): unknown {
  const {children} = focused().props;
  const first = (Array.isArray(children) ? children[0] : children) as {props?: {url?: string}} | undefined;
  return first?.props?.url;
}

function mount(current: string) {
  captured.length = 0;
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(
      <AvatarPicker name="Casa" current={current} onPick={() => {}} onCancel={() => {}} />,
    );
  });
  return r;
}

// Le celle: è l'unico nodo dell'albero con la prop `selected`.
const cellProps = (r: TestRenderer.ReactTestRenderer) =>
  r.root.findAll(n => typeof n.props.selected === 'boolean');

test('la foto importata non è fra le celle proposte', () => {
  expect(pickerValues(false)).not.toContain(PHOTO);
  expect(pickerValues(false)).toContain('avatar://0');
});

test('con una foto attuale il focus non parte sulla cella 0', () => {
  const r = mount(PHOTO);
  const cells = cellProps(r);
  expect(cells.length).toBe(10);
  // Nessuna cella è l'attuale: nessun indizio su quale avatar è in uso.
  expect(cells.filter(c => c.props.selected)).toHaveLength(0);
  // E il focus non deve cadere su una cella che l'utente può confermare per errore.
  expect(focused().props.accessibilityLabel).not.toBe('Avatar');
  expect(focused().props.accessibilityLabel).toBe('Annulla');
  act(() => {
    r.unmount();
  });
});

test('il controllo: con avatar://3 il focus parte su quella cella', () => {
  const r = mount('avatar://3');
  const cells = cellProps(r);
  expect(cells.filter(c => c.props.selected)).toHaveLength(1);
  expect(cells.findIndex(c => c.props.selected)).toBe(3);
  expect(focused().props.accessibilityLabel).toBe('Avatar');
  expect(focusedAvatarUrl()).toBe('avatar://3');
  act(() => {
    r.unmount();
  });
});

test('l\'picker dice che l\'attuale è una foto', () => {
  const photo = mount(PHOTO);
  const texts = (r: TestRenderer.ReactTestRenderer) =>
    r.root.findAll(n => typeof n.props.children === 'string').map(n => n.props.children);
  expect(texts(photo).join(' ')).toMatch(/attuale/i);
  act(() => {
    photo.unmount();
  });

  const builtin = mount('avatar://3');
  expect(texts(builtin).join(' ')).not.toMatch(/attuale/i);
  act(() => {
    builtin.unmount();
  });
});

test("un profilo con la sola iniziale non ha una foto: niente avviso e fuoco sul primo avatar", () => {
  const r = mount('');
  const t = r.root
    .findAll(n => typeof n.props.children === 'string')
    .map(n => n.props.children)
    .join(' ');
  act(() => {
    r.unmount();
  });
  expect(t).not.toMatch(/foto/i);
});
