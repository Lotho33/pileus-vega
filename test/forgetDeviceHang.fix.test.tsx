// Regression: "Dimentica questo dispositivo" (Impostazioni › Profilo) awaited
// LockProfile with the 20 s unary default plus grpcWeb's 3 s guard, so on a
// half-dead connection the settings screen stayed frozen for ~23 s, and when
// the guard finally fired forgetDevice went on to exitProfile() — expelling the
// user from whichever profile he had entered meanwhile.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {ProfileResponse} from '../src/gen/auth';

// A request that never answers: send() records what the client asked for and
// returns, so neither onload nor onerror ever fires. abort() is a no-op, the
// half-dead-connection behaviour the client's own guard exists for.
const sent: {url: string; timeout: number}[] = [];
class HangingXHR {
  url = '';
  timeout = 0;
  status = 0;
  response: ArrayBuffer | null = null;
  onload?: () => void;
  onerror?: () => void;
  ontimeout?: () => void;
  onabort?: () => void;
  open(_m: string, u: string) {
    this.url = u;
  }
  setRequestHeader() {}
  getAllResponseHeaders(): string | null {
    return null;
  }
  abort() {}
  send() {
    sent.push({url: this.url, timeout: this.timeout});
  }
}

jest.mock('../src/core/session', () => ({
  emptySession: () => ({
    serverInput: '',
    deviceId: '',
    deviceJwt: '',
    expiresAt: 0,
    lastProfileId: '',
    defaultProfileId: '',
  }),
  readSession: jest.fn(async () => ({
    serverInput: '192.168.1.10',
    deviceId: 'dev',
    deviceJwt: 'jwt',
    // Far enough out to skip the boot refresh: nothing else goes out at boot.
    expiresAt: Math.floor(Date.now() / 1000) + 30 * 24 * 3600,
    lastProfileId: 'p1',
    defaultProfileId: '',
  })),
  writeSession: jest.fn(async () => {}),
  uuidV4: () => 'dev',
}));
jest.mock('../src/core/language', () => ({
  loadLanguageMemory: jest.fn(async () => {}),
  setLanguageProfile: jest.fn(),
}));
jest.mock('../src/core/metrics', () => ({loadMetrics: jest.fn(async () => {}), _cancelSave: jest.fn()}));
jest.mock('../src/core/recentSearches', () => ({loadRecentSearches: jest.fn(async () => {})}));
jest.mock('../src/core/remote', () => ({clearRemoteAccess: jest.fn()}));

import {AuthProvider, useAuth} from '../src/state/auth';

const p = (profileId: string, name: string): ProfileResponse =>
  ({profileId, name, pinProtected: true, unlocked: true, preferencesJson: ''} as ProfileResponse);

/** Only what this test drives, so AuthState needn't be exported for it. */
type Captured = {
  phase: string;
  selectProfile(profile: ProfileResponse): void;
  forgetDevice(profileId: string): Promise<void>;
};
let captured: Captured | null = null;
const Capture = () => {
  captured = useAuth();
  return null;
};

const lockRequests = () => sent.filter(s => s.url.includes('/LockProfile'));

describe('"Dimentica questo dispositivo" on an unreachable server', () => {
  beforeEach(() => {
    sent.length = 0;
    captured = null;
    (globalThis as any).XMLHttpRequest = HangingXHR;
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const mount = async () => {
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(
        <AuthProvider>
          <Capture />
        </AuthProvider>,
      );
    });
    return r;
  };

  // Let the promises settle and the fake timers run to `ms`.
  const advance = async (ms: number) => {
    await act(async () => {
      jest.advanceTimersByTime(ms);
      for (let i = 0; i < 60; i++) {
        await Promise.resolve();
      }
    });
  };

  it('gives up in seconds instead of holding the screen for 20 s + 3 s', async () => {
    const r = await mount();
    expect(captured?.phase).toBe('profiles');
    await act(async () => {
      captured?.selectProfile(p('p1', 'Uno'));
    });
    expect(captured?.phase).toBe('home');

    let pending!: Promise<void>;
    await act(async () => {
      pending = captured!.forgetDevice('p1');
    });

    const locks = lockRequests();
    expect(locks).toHaveLength(1);
    // The unary default (20 s) plus grpcWeb's 3 s guard is what froze it.
    expect(locks[0].timeout).toBeLessThanOrEqual(5000);
    expect(captured?.phase).toBe('home');

    // Well past a short deadline and its guard, still not the 23 s default.
    await advance(9000);
    await pending;
    expect(captured?.phase).toBe('profiles');
    await act(async () => {
      r.unmount();
    });
  });

  it('does not expel the profile entered while LockProfile was out', async () => {
    const r = await mount();
    await act(async () => {
      captured?.selectProfile(p('p1', 'Uno'));
    });
    expect(captured?.phase).toBe('home');

    let pending!: Promise<void>;
    await act(async () => {
      pending = captured!.forgetDevice('p1');
    });
    // The user cancels the dialog and enters another profile by hand.
    await act(async () => {
      captured?.selectProfile(p('p2', 'Due'));
    });
    expect(captured?.phase).toBe('home');

    // The deadline expires (and the default 23 s guard too).
    await advance(30000);
    await pending;
    expect(captured?.phase).toBe('home');
    expect(captured?.phase).not.toBe('profiles');
    await act(async () => {
      r.unmount();
    });
  });
});