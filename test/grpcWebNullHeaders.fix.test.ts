// kepler's XMLHttpRequest.getAllResponseHeaders() returns null when the native
// side delivered no header map (@amazon-devices/react-native-kepler/
// Libraries/Network/XMLHttpRequest.js:499-503, with setResponseHeaders at :721
// doing `responseHeaders || null`). Parsing that null used to throw inside
// onload — after done() had already cleared the guard timer — so the RPC
// promise never settled: 'booting' never ends and the splash stays on screen.
import {ListProfilesResponse} from '../src/gen/auth';
import * as auth from '../src/gen/auth';
import {GrpcError, GrpcStatus, GrpcWebClient} from '../src/core/grpcWeb';

function frame(flag: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + payload.length);
  out[0] = flag;
  new DataView(out.buffer).setUint32(1, payload.length, false);
  out.set(payload, 5);
  return out;
}
const ascii = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0));
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

// XHR double shaped like kepler's: no response headers, and onload dispatched
// by the native layer (not synchronously out of send()), so a throw inside it
// cannot be turned into a rejection by the Promise executor.
class NullHeadersXHR {
  static next: {status: number; body: Uint8Array};
  static last: NullHeadersXHR;
  static handlerError: unknown;
  method = '';
  url = '';
  reqHeaders: Record<string, string> = {};
  responseType = '';
  timeout = 0;
  status = 0;
  response: ArrayBuffer | null = null;
  onload?: () => void;
  onerror?: () => void;
  ontimeout?: () => void;
  onabort?: () => void;
  open(m: string, u: string) {
    this.method = m;
    this.url = u;
  }
  setRequestHeader(k: string, v: string) {
    this.reqHeaders[k] = v;
  }
  getAllResponseHeaders(): string | null {
    return null;
  }
  abort() {
    this.onabort?.();
  }
  send(_b: ArrayBuffer) {
    NullHeadersXHR.last = this;
    this.status = NullHeadersXHR.next.status;
    this.response = NullHeadersXHR.next.body.slice().buffer;
    setTimeout(() => {
      try {
        this.onload?.();
      } catch (e) {
        NullHeadersXHR.handlerError = e;
      }
    }, 0);
  }
}

// The call chain is several awaits deep; drain enough microtasks for it to land.
async function flush(rounds = 25): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

describe('grpcWeb without response headers', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    NullHeadersXHR.handlerError = undefined;
    (globalThis as any).XMLHttpRequest = NullHeadersXHR;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('settles the call when getAllResponseHeaders() is null (status from the trailer)', async () => {
    const payload = ListProfilesResponse.encode(
      ListProfilesResponse.fromPartial({profiles: [{profileId: 'p1', name: 'Anna'}]}),
    ).finish();
    NullHeadersXHR.next = {
      status: 200,
      body: concat(frame(0, payload), frame(0x80, ascii('grpc-status: 0\r\n'))),
    };
    const c = new GrpcWebClient('http://h:8000');
    let settled: 'resolve' | 'reject' | null = null;
    let value: any;
    c.unary(
      '/mycelium.AuthService/ListProfiles',
      auth.ListProfilesRequest,
      auth.ListProfilesResponse,
      {},
      {timeoutMs: 5000},
    ).then(
      r => {
        settled = 'resolve';
        value = r;
      },
      e => {
        settled = 'reject';
        value = e;
      },
    );
    jest.advanceTimersByTime(10);
    await flush();
    // Well past the 5 s deadline and its 3 s guard: an orphaned call stays open.
    jest.advanceTimersByTime(120000);
    await flush();

    expect(settled).toBe('resolve');
    expect(NullHeadersXHR.handlerError).toBeUndefined();
    expect(value.profiles[0]).toMatchObject({profileId: 'p1', name: 'Anna'});
  });

  it('rejects with a gRPC error instead of hanging on a non-200 with no headers', async () => {
    NullHeadersXHR.next = {status: 503, body: new Uint8Array(0)};
    const c = new GrpcWebClient('http://h:8000');
    let settled: 'resolve' | 'reject' | null = null;
    let value: any;
    c.unary('/mycelium.AuthService/ListProfiles', auth.ListProfilesRequest, auth.ListProfilesResponse, {}, {timeoutMs: 5000}).then(
      r => {
        settled = 'resolve';
        value = r;
      },
      e => {
        settled = 'reject';
        value = e;
      },
    );
    jest.advanceTimersByTime(10);
    await flush();
    jest.advanceTimersByTime(120000);
    await flush();

    expect(settled).toBe('reject');
    expect(NullHeadersXHR.handlerError).toBeUndefined();
    expect(value).toBeInstanceOf(GrpcError);
    expect(value.code).toBe(GrpcStatus.UNAVAILABLE);
  });
});