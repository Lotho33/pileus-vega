// Regression: an unlock refused by the server (wrong PIN) must leave the
// gRPC client where it was. unlock() points the client at the profile it is
// unlocking before the call, and setProfile() drops the session token with
// the old id: on a rejected PIN the client would stay on the locked profile,
// with no session, sending those credentials with every following RPC.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockSelect = jest.fn();
const mockChangeServer = jest.fn();
const mockSessionExpired = jest.fn();
const mockUnlock = jest.fn();

// Stable identities: the screen's load() is a useCallback on sessionExpired.
const mockAuth = {
  session: {lastProfileId: ''},
  selectProfile: mockSelect,
  changeServer: mockChangeServer,
  sessionExpired: mockSessionExpired,
};

const mockLocked = {profileId: 'bloccato', name: 'Bloccato', avatarUrl: '', pinProtected: true, unlocked: false};

// The real Mycelium (so `creds` are the ones the app sends), fake transport.
jest.mock('../src/core/grpcWeb', () => {
  const actual = jest.requireActual('../src/core/grpcWeb');
  class FakeTransport {
    setOrigin() {}
    getOrigin() {
      return '';
    }
    unary(path: string) {
      if (path.endsWith('/ListProfiles')) {
        return Promise.resolve({profiles: [mockLocked]});
      }
      if (path.endsWith('/UnlockProfile')) {
        return mockUnlock(path);
      }
      return Promise.resolve({});
    }
  }
  // A Proxy, not a spread: the module's exports are lazy getters.
  return new Proxy(actual, {get: (t, k) => (k === 'GrpcWebClient' ? FakeTransport : (t as never)[k])});
});

// kepler's jest mock has no working Dimensions; the screen measures the
// window to scale its tiles. A Proxy, not a spread: lazy getters.
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    Dimensions: {
      get: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    // The preset's mock returns undefined from addEventListener, and the PIN
    // pad registers a Back handler whose cleanup calls sub.remove().
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

// "Hardware modesto": every tile and key eases its focus scale with a
// native-driver Animated.timing whose timer outlives the test.
jest.mock('../src/core/lowPower', () => ({
  __esModule: true,
  lowPowerUi: () => true,
  useLowPower: () => true,
  applyLowPower: () => {},
  autoLowPower: () => true,
}));

jest.mock('../src/state/auth', () => ({
  __esModule: true,
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  useAuth: () => mockAuth,
}));

import {mycelium} from '../src/core/api';
import {GrpcError, GrpcStatus} from '../src/core/grpcWeb';
import {ProfilesScreen} from '../src/screens/ProfilesScreen';

function press(r: TestRenderer.ReactTestRenderer, label: string) {
  const n = r.root.find(x => x.props.accessibilityLabel === label && typeof x.props.onPress === 'function');
  act(() => n.props.onPress());
}

describe('a wrong profile PIN', () => {
  beforeEach(() => {
    mockSelect.mockClear();
    mockUnlock.mockReset();
    mycelium.creds.profileId = 'attivo';
    mycelium.creds.profileSession = 'sess-attivo';
  });

  it('leaves the client on the profile it was on, and keeps its session', async () => {
    mockUnlock.mockRejectedValue(new GrpcError(GrpcStatus.PERMISSION_DENIED, 'PIN errato'));
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<ProfilesScreen />);
    });
    press(r, 'Bloccato');
    for (const d of ['1', '2', '3', '4']) {
      press(r, d);
    }
    press(r, 'Sblocca');
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockUnlock).toHaveBeenCalledTimes(1);
    // No profile was chosen: the app is still where it was.
    expect(mockSelect).not.toHaveBeenCalled();
    // …and the client too: the active profile and its session survive.
    expect(mycelium.creds.profileId).toBe('attivo');
    expect(mycelium.creds.profileSession).toBe('sess-attivo');
    r.unmount();
  });
});