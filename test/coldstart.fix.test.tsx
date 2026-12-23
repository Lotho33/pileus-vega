// Cold start on a half-dead connection: the boot RPCs must not each wait the
// 20 s unary default in series. core/grpcWeb documents this connection
// (after the PC/TV slept the request gets neither an answer nor an abort), so
// the splash stayed up for ~40 s with an inert remote.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import AsyncStorage from '@amazon-devices/react-native-async-storage__async-storage';
import * as auth from '../src/gen/auth';
import {AuthProvider, useAuth} from '../src/state/auth';
import type {Phase} from '../src/state/auth';

const KEY = 'pileus.session.v1';

function frame(flag: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + payload.length);
  out[0] = flag;
  new DataView(out.buffer).setUint32(1, payload.length, false);
  out.set(payload, 5);
  return out;
}
const ascii = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0));
/** A 200 body with one message and a grpc-status: 0 trailer. */
const okBody = (payload: Uint8Array) => {
  const head = frame(0, payload);
  const tail = frame(0x80, ascii('grpc-status: 0\r\n'));
  const out = new Uint8Array(head.length + tail.length);
  out.set(head, 0);
  out.set(tail, head.length);
  return out;
};

interface Sent {
  url: string;
  /** The XHR deadline the client asked for (0 = none, i.e. the 20 s default). */
  timeout: number;
  at: number;
}
let sent: Sent[] = [];
/** URL suffix → body. A method missing here never answers, never errors. */
let answers: Record<string, Uint8Array> = {};
/** Virtual clock, only for asserting when the requests went out. */
let vnow = 0;

class FakeXHR {
  url = '';
  timeout = 0;
  status = 0;
  responseType = '';
  response: ArrayBuffer | null = null;
  onload?: () => void;
  onerror?: () => void;
  ontimeout?: () => void;
  onabort?: () => void;
  open(_m: string, u: string) {
    this.url = u;
  }
  setRequestHeader(_k: string, _v: string) {}
  getAllResponseHeaders() {
    return '';
  }
  // The device behaviour the guard in core/grpcWeb exists for: the abort does
  // not stop anything, the request simply hangs.
  abort() {}
  send(_b: ArrayBuffer) {
    sent.push({url: this.url, timeout: this.timeout, at: vnow});
    const hit = Object.keys(answers).find(p => this.url.endsWith(p));
    if (!hit) {
      return;
    }
    this.status = 200;
    this.response = answers[hit].slice().buffer;
    Promise.resolve().then(() => this.onload?.());
  }
}

let phase: Phase = 'booting';
function Probe() {
  phase = useAuth().phase;
  return null;
}

const DAY = 24 * 3600;

async function boot(defaultProfileId = 'p-default', expiresInSecs = 3 * DAY) {
  await AsyncStorage.setItem(
    KEY,
    JSON.stringify({
      serverInput: 'http://10.0.0.2:8000',
      deviceId: 'dev-1',
      deviceJwt: 'jwt-old',
      expiresAt: Math.floor(Date.now() / 1000) + expiresInSecs,
      lastProfileId: '',
      defaultProfileId,
    }),
  );
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
  });
  return () => act(() => r.unmount());
}

/** Advances the fake clock and lets the promise chain settle. */
async function flush(ms: number) {
  vnow += ms;
  await act(async () => {
    jest.advanceTimersByTime(ms);
    for (let i = 0; i < 40; i++) {
      await Promise.resolve();
    }
  });
}

describe('cold start with a server that never answers', () => {
  beforeEach(() => {
    sent = [];
    answers = {};
    vnow = 0;
    phase = 'booting';
    (globalThis as any).XMLHttpRequest = FakeXHR;
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('starts RefreshToken and ListProfiles together, with a few-second deadline', async () => {
    const unmount = await boot();
    await flush(100);
    // Parallel: both are in flight at t≈0, the list does not wait for the
    // token refresh. Serially only one would have gone out.
    expect(sent.length).toBe(2);
    expect(sent.map(s => s.url)).toEqual([
      'http://10.0.0.2:8000/grpc/mycelium.AuthService/RefreshToken',
      'http://10.0.0.2:8000/grpc/mycelium.AuthService/ListProfiles',
    ]);
    expect(sent.every(s => s.timeout > 0 && s.timeout <= 5000)).toBe(true);
    unmount();
  });

  it('leaves the splash after one short deadline, not two 20 s ones', async () => {
    const unmount = await boot();
    await flush(100);
    // t = 7.9 s: past the 5 s XHR deadline, before the client's own guard.
    await flush(7800);
    expect(phase).toBe('booting');
    await flush(200);
    // First interactive screen: the picker, which shows the error and "Riprova".
    expect(phase).toBe('profiles');
    unmount();
  });

  it('leaves the splash on a single hanging boot RPC too', async () => {
    const unmount = await boot('');
    await flush(100);
    expect(sent.length).toBe(1);
    await flush(8100);
    expect(phase).toBe('profiles');
    unmount();
  });

  // Control: an answering server still goes straight into the default profile.
  it('still enters the default profile when the server answers', async () => {
    answers = {
      RefreshToken: okBody(
        auth.AuthorizeDeviceResponse.encode(
          auth.AuthorizeDeviceResponse.fromPartial({
            deviceJwt: 'jwt-new',
            expiresAt: Math.floor(Date.now() / 1000) + 30 * DAY,
          }),
        ).finish(),
      ),
      ListProfiles: okBody(
        auth.ListProfilesResponse.encode(
          auth.ListProfilesResponse.fromPartial({
            profiles: [auth.ProfileResponse.fromPartial({profileId: 'p-default', name: 'Anna', unlocked: true})],
          }),
        ).finish(),
      ),
    };
    const unmount = await boot();
    await flush(100);
    expect(phase).toBe('home');
    unmount();
  });
});
