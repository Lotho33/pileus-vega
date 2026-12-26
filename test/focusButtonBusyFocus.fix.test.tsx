// Regression (audit: «busy» disabilita il pulsante su cui l'utente sta e
// nessun codice riporta il focus»): kepler rende un Pressable con `disabled`
// NON focusable (Libraries/Components/Pressable/Pressable.js:
// `focusable: focusable !== false && disabled !== true …`), e `FocusButton`
// passava `disabled || busy`. Premendo «Sblocca»/«Connetti»/«Autorizza» il
// pulsante sotto le dita usciva dalla mappa del focus per tutta la RPC, e con
// `busy` di nuovo false nessuno lo riprendeva (nessun focusSoon nei call
// site): l'utente doveva risalire col D-pad per ritentare.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {FocusButton} from '../src/components/FocusButton';

const mockUnlock = jest.fn();
const mockSetProfile = jest.fn();
const mockSelectProfile = jest.fn();
const mockChangeServer = jest.fn();
const mockSessionExpired = jest.fn();
const mockProfiles = [
  {profileId: 'p1', name: 'Marco', avatarUrl: '', preferencesJson: '', pinProtected: true, unlocked: false},
];
const mockListProfiles = jest.fn(async () => mockProfiles);
jest.mock('../src/core/api', () => ({
  mycelium: {
    creds: {profileId: ''},
    listProfiles: () => mockListProfiles(),
    setProfile: (id: string) => mockSetProfile(id),
    unlockProfile: (id: string, pin: string, remember: boolean) => mockUnlock(id, pin, remember),
  },
}));
const mockAuth = {
  session: {lastProfileId: ''},
  selectProfile: mockSelectProfile,
  changeServer: mockChangeServer,
  sessionExpired: mockSessionExpired,
};
jest.mock('../src/state/auth', () => ({useAuth: () => mockAuth, errorText: () => 'Errore.'}));
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  return new Proxy(actual, {
    get: (t, k) => (k === 'useKeplerBackHandler' ? () => ({addEventListener: () => ({remove: () => {}})}) : t[k]),
  });
});

import {ProfilesScreen} from '../src/screens/ProfilesScreen';

/** Il nodo host del Pressable: è lui che porta `focusable` al motore nativo. */
function hostNode(r: TestRenderer.ReactTestRenderer, label: string): TestRenderer.ReactTestInstance {
  return r.root.find(
    n => typeof n.type === 'string' && n.props.accessibilityLabel === label && n.props.focusable !== undefined,
  );
}

// Body in braces on purpose: returning the handler's promise makes act() wait
// for the in-flight RPC, so the `busy` render would never be committed here.
function press(r: TestRenderer.ReactTestRenderer, label: string) {
  const node = r.root.find(
    n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function',
  );
  act(() => {
    node.props.onPress();
  });
}

describe('FocusButton busy', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('while busy the button stays in the focus map', () => {
    const onPress = jest.fn();
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<FocusButton label="Connetti" busy={false} onPress={onPress} />);
    });
    expect(hostNode(r, 'Connetti').props.focusable).toBe(true);
    act(() => {
      r.update(<FocusButton label="Connetti" busy onPress={onPress} />);
    });
    expect(hostNode(r, 'Connetti').props.focusable).toBe(true);
    act(() => {
      r.update(<FocusButton label="Connetti" busy={false} onPress={onPress} />);
    });
    expect(hostNode(r, 'Connetti').props.focusable).toBe(true);
  });

  it('a press while busy starts nothing', () => {
    const onPress = jest.fn();
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<FocusButton label="Autorizza" busy onPress={onPress} />);
    });
    // Con «busy» il Pressable non deve più avere un onPress da chiamare: se c'è
    // (prima della correzione) premere non deve partire niente.
    const pressable = r.root.findAll(
      n => n.props.accessibilityLabel === 'Autorizza' && typeof n.props.onPress === 'function',
    )[0];
    if (pressable) {
      act(() => {
        pressable.props.onPress();
      });
    }
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe('«Sblocca» with a pending UnlockProfile', () => {
  beforeEach(() => {
    mockUnlock.mockClear();
    mockSetProfile.mockClear();
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('the button the user is on keeps its focus for the whole RPC', async () => {
    let resolveUnlock: () => void = () => {};
    mockUnlock.mockImplementation(() => new Promise<void>(res => (resolveUnlock = res)));
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<ProfilesScreen />);
    });
    press(r, 'Marco'); // il tile apre il tastierino
    press(r, '1');
    press(r, 'Sblocca'); // la RPC parte e resta in volo
    expect(mockUnlock).toHaveBeenCalledTimes(1);
    // Il pulsante è quello focalizzato dall'OK dell'utente: non deve uscire
    // dalla mappa del focus mentre la richiesta è in corso.
    expect(hostNode(r, 'Sblocca').props.focusable).toBe(true);
    await act(async () => {
      resolveUnlock();
    });
    expect(hostNode(r, 'Sblocca').props.focusable).toBe(true);
  });
});