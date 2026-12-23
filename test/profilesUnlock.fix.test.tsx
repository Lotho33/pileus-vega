// Regression: «Invio» on the PIN keypad must not start a second UnlockProfile
// while the first RPC is still in flight. The «Sblocca» button is gated on
// `busy` (FocusButton's `disabled`), the keyboard's onSubmit reached
// ProfilesScreen.unlock() directly, so a key repeat on the remote could spend
// the server's attempt counter.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockUnlock = jest.fn();
const mockSetProfile = jest.fn();
const mockSelectProfile = jest.fn();
const mockChangeServer = jest.fn();
const mockSessionExpired = jest.fn();
const mockProfiles = [
  {profileId: 'p1', name: 'Marco', avatarUrl: '', preferencesJson: '', pinProtected: true, unlocked: false},
];
const mockListProfiles = jest.fn(async () => mockProfiles);
// jest.mock factories may only read out-of-scope names prefixed with `mock`.
jest.mock('../src/core/api', () => ({
  mycelium: {
    creds: {profileId: ''},
    listProfiles: () => mockListProfiles(),
    setProfile: (id: string) => mockSetProfile(id),
    unlockProfile: (id: string, pin: string, remember: boolean) => mockUnlock(id, pin, remember),
  },
}));
// One stable object: fresh jest.fn() identities per render would loop the
// screen's useCallback/useEffect chain and hang act().
const mockAuth = {
  session: {lastProfileId: ''},
  selectProfile: mockSelectProfile,
  changeServer: mockChangeServer,
  sessionExpired: mockSessionExpired,
};
jest.mock('../src/state/auth', () => ({useAuth: () => mockAuth, errorText: () => 'Errore.'}));
// The preset's mock returns undefined from addEventListener, and the PIN pad
// registers a Back handler whose cleanup calls sub.remove().
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  return new Proxy(actual, {
    get: (t, k) => (k === 'useKeplerBackHandler' ? () => ({addEventListener: () => ({remove: () => {}})}) : t[k]),
  });
});

import {ProfilesScreen} from '../src/screens/ProfilesScreen';

function press(r: TestRenderer.ReactTestRenderer, label: string) {
  const node = r.root.find(
    n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function',
  );
  act(() => node.props.onPress());
}

describe('PIN keypad submit', () => {
  beforeEach(() => {
    mockUnlock.mockClear();
    mockSetProfile.mockClear();
    // The keys' focus zoom schedules a timing tick; left on the real clock it
    // fires after teardown and crashes the runner.
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('a second «Invio» while the first UnlockProfile is pending sends nothing', async () => {
    let resolveUnlock: () => void = () => {};
    mockUnlock.mockImplementation(() => new Promise<void>(res => (resolveUnlock = res)));
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<ProfilesScreen />);
    });
    press(r, 'Marco'); // the tile opens the keypad
    press(r, '1'); // type the PIN
    press(r, 'Invio'); // first submit, RPC still in flight
    press(r, 'Invio'); // key repeat
    expect(mockUnlock).toHaveBeenCalledTimes(1);
    expect(mockUnlock).toHaveBeenCalledWith('p1', '1', false);
    await act(async () => {
      resolveUnlock();
    });
  });
});