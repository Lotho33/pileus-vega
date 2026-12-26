// Regression (audit): il "last net" di SafeRoot (src/App.tsx) metteva la key
// sull'ErrorBoundary stesso e l'unico controllo del pannello, «Indietro»,
// rimontava Root da zero. Una schermata che fallisce a ogni disegno (la risposta
// live che il layout non aspettava, 12/2026) riportava quindi l'utente sullo
// stesso pannello, per sempre: nessuna uscita per cambiare server o profilo.
// Ora, oltre il secondo reset consecutivo, l'uscita è la schermata di
// connessione; il rimount resta per l'errore pasajero.

import React, {useEffect} from 'react';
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

jest.mock('../src/core/focus', () => ({__esModule: true, focusSoon: () => () => {}, requestFocus: () => false}));
// Il zoom del focus del pulsante: un Animated.timing che, lasciando il pannello
// montato, continuerebbe a girare dopo la fine del test.
jest.mock('../src/components/Motion', () => ({__esModule: true, FocusTint: () => null, useFocusScale: () => 1}));
jest.mock('../src/core/perf', () => ({__esModule: true, activity: () => undefined, _internal: {stop: () => undefined}}));
jest.mock('../src/core/devicePrefs', () => ({__esModule: true, loadDevicePrefs: () => Promise.resolve({})}));
jest.mock('../src/core/screenInset', () => ({
  __esModule: true,
  loadScreenInset: () => Promise.resolve(0),
  useScreenInset: () => 0,
}));
jest.mock('../src/components/RemoteAccessDialog', () => ({__esModule: true, RemoteAccessHost: () => null}));

// La fase e il «Cambia server»: il mock cambia fase come fa l'AuthProvider.
const mockAuth = {phase: 'home', changeServer: jest.fn()};
jest.mock('../src/state/auth', () => ({
  __esModule: true,
  useAuth: () => ({phase: mockAuth.phase, changeServer: mockAuth.changeServer}),
}));

// Lo splash chiude appena l'app sa dove andare, come il vero.
jest.mock('../src/screens/BootSplash', () => ({
  __esModule: true,
  BootSplash: ({ready, onDone}: {ready: boolean; onDone: () => void}) => {
    require('react').useEffect(() => {
      if (ready) {
        onDone();
      }
    }, [ready]);
    return null;
  },
}));

// La schermata che fallisce a ogni disegno (finché `mockHome.throws`).
const mockHome = {throws: true};
jest.mock('../src/screens/HomeScreen', () => ({
  __esModule: true,
  HomeScreen: () => {
    if (mockHome.throws) {
      throw new Error('risposta live non attesa');
    }
    return null;
  },
}));
jest.mock('../src/screens/ConnectScreen', () => ({
  __esModule: true,
  ConnectScreen: () => {
    const {Text} = require('../src/components/Text');
    return require('react').createElement(Text, null, 'Schermata di connessione');
  },
}));
jest.mock('../src/screens/PairingScreen', () => ({__esModule: true, PairingScreen: () => null}));
jest.mock('../src/screens/ProfilesScreen', () => ({__esModule: true, ProfilesScreen: () => null}));

import {SafeRoot} from '../src/App';

type R = TestRenderer.ReactTestRenderer;

/** Tutto il testo disegnato: il titolo del pannello, il messaggio, i pulsanti. */
function drawn(r: R): string {
  return r.root
    .findAll(n => typeof n.props.children === 'string')
    .map(n => n.props.children as string)
    .join('\n');
}

/** I controlli premibili del pannello (un solo `onPress` per pulsante). */
function pressables(r: R): string[] {
  return r.root
    .findAll(n => typeof n.props.onPress === 'function' && typeof n.props.accessibilityLabel === 'string')
    .map(n => n.props.accessibilityLabel as string);
}

function press(r: R, label: string) {
  const btn = r.root.findAll(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
  expect(btn.length).toBe(1);
  act(() => {
    btn[0].props.onPress();
  });
}

function mount(): R {
  let r!: R;
  act(() => {
    r = TestRenderer.create(<SafeRoot />);
  });
  return r;
}

beforeEach(() => {
  mockAuth.phase = 'home';
  mockAuth.changeServer.mockReset();
  mockAuth.changeServer.mockImplementation(async () => {
    mockAuth.phase = 'connect';
  });
  mockHome.throws = true;
});

test('un errore che si ripete non tiene l\'utente sul pannello: l\'uscita è la schermata del server', async () => {
  const r = mount();
  // Il pannello, con il messaggio dell'errore e un solo controllo.
  expect(drawn(r)).toContain('Si è verificato un errore');
  expect(drawn(r)).toContain('risposta live non attesa');
  expect(pressables(r)).toEqual(['Indietro']);

  // I primi due «Indietro» sono il rimount di sempre (l'errore pasajero si
  // recupera così) e non toccano il server.
  press(r, 'Indietro');
  expect(drawn(r)).toContain('risposta live non attesa');
  press(r, 'Indietro');
  expect(drawn(r)).toContain('risposta live non attesa');
  expect(mockAuth.changeServer).not.toHaveBeenCalled();

  // Il terzo esce: «Cambia server», e il pannello non torna più.
  press(r, 'Indietro');
  await act(async () => {
    await Promise.resolve();
  });
  expect(mockAuth.changeServer).toHaveBeenCalledTimes(1);
  expect(drawn(r)).not.toContain('Si è verificato un errore');
  expect(drawn(r)).toContain('Schermata di connessione');
});

test('l\'errore pasajero si recupera ancora con un solo «Indietro»', () => {
  const r = mount();
  expect(drawn(r)).toContain('Si è verificato un errore');
  // La schermata funziona di nuovo: il rimount la rimette in piedi.
  mockHome.throws = false;
  press(r, 'Indietro');
  expect(drawn(r)).not.toContain('Si è verificato un errore');
  expect(mockAuth.changeServer).not.toHaveBeenCalled();
});