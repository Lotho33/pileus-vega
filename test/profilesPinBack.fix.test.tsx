// Regressions:
// 1. «Indietro» with the PIN pad open exited the whole app: ProfilesScreen
//    registered no `hardwareBackPress` listener, so the platform's Back fell
//    through to the root (Vega: the app closes, web: remote.ts exitApp()).
// 2. After the active profile is deleted, `session.lastProfileId` still names
//    a profile that is no longer in the list, so no tile got
//    `hasTVPreferredFocus` and the row came up with no initial focus.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockList = jest.fn();
const mockUnlock = jest.fn();
const mockSetProfile = jest.fn();
const mockSelectProfile = jest.fn();
const mockBackListeners: Array<() => boolean | null | undefined> = [];

jest.mock('../src/core/api', () => ({
  mycelium: {
    creds: {profileId: ''},
    listProfiles: () => mockList(),
    setProfile: (id: string) => mockSetProfile(id),
    unlockProfile: (id: string, pin: string, remember: boolean) => mockUnlock(id, pin, remember),
  },
}));

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  return new Proxy(actual, {
    get(target, prop) {
      if (prop === 'TVFocusGuideView') {
        return actual.View;
      }
      if (prop === 'useKeplerBackHandler') {
        return () => ({
          addEventListener: (_name: string, fn: () => boolean | null | undefined) => {
            mockBackListeners.push(fn);
            return {
              remove: () => {
                const i = mockBackListeners.indexOf(fn);
                if (i >= 0) {
                  mockBackListeners.splice(i, 1);
                }
              },
            };
          },
        });
      }
      return Reflect.get(target, prop, target);
    },
  });
});

function authFor(session: {lastProfileId: string}) {
  // One stable object: fresh jest.fn() identities per render would loop the
  // screen's useCallback/useEffect chain and hang act().
  return {
    session,
    selectProfile: mockSelectProfile,
    changeServer: jest.fn(),
    sessionExpired: jest.fn(),
  };
}
let mockAuth = authFor({lastProfileId: ''});
jest.mock('../src/state/auth', () => ({useAuth: () => mockAuth, errorText: () => 'Errore.'}));

import {ProfilesScreen} from '../src/screens/ProfilesScreen';

function text(r: TestRenderer.ReactTestRenderer): string {
  return JSON.stringify(r.toJSON());
}

describe('ProfilesScreen: Back and initial focus', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockBackListeners.length = 0;
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('Back on the PIN pad cancels the entry instead of leaving it open', async () => {
    mockAuth = authFor({lastProfileId: ''});
    mockList.mockResolvedValue([{profileId: 'p1', name: 'Marco', avatarUrl: '', pinProtected: true, unlocked: false}]);
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<ProfilesScreen />);
    });
    act(() => {
      r.root.find(n => n.props.accessibilityLabel === 'Marco').props.onPress();
    });
    expect(text(r)).toContain('Inserisci il PIN del profilo');
    // Newest handler first, like the platform's Back stack; an empty stack
    // means the app itself takes the key.
    expect(mockBackListeners.length).toBeGreaterThan(0);
    act(() => {
      for (let i = mockBackListeners.length - 1; i >= 0; i--) {
        if (mockBackListeners[i]() === true) {
          break;
        }
      }
    });
    expect(text(r)).not.toContain('Inserisci il PIN del profilo');
  });

  it('gives the first tile the initial focus when lastProfileId is gone', async () => {
    mockAuth = authFor({lastProfileId: 'deleted'});
    mockList.mockResolvedValue([
      {profileId: 'p1', name: 'Marco', avatarUrl: '', pinProtected: false, unlocked: true},
      {profileId: 'p2', name: 'Luca', avatarUrl: '', pinProtected: false, unlocked: true},
    ]);
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<ProfilesScreen />);
    });
    expect(text(r)).toContain('Marco');
    const preferred = r.root.findAll(n => n.props.hasTVPreferredFocus === true);
    expect(preferred.length).toBeGreaterThan(0);
    expect(preferred.some(n => n.props.accessibilityLabel === 'Marco')).toBe(true);
  });
});
