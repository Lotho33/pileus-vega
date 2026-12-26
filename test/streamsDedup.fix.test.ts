// Regression (audit: GetStreams è l'unica lettura del pipeline senza cache):
// GetDetails sta in cache 60 s, GetStreams no. Riaprire la pagina dei dettagli
// entro quel TTL fa ripartire da zero i pulsanti delle sources (spinner e
// round trip di nuovo), e due chiamate sullo stesso titolo (doppio OK, o il
// popup e la dialog scarica) mandano due GetStreams paralleli per lo stesso
// mediaId, mentre getDetails condivida la promise.

import {mycelium} from '../src/core/api';
import {GrpcWebClient} from '../src/core/grpcWeb';

/** One entry per round trip: the RPC method name. */
let calls: string[] = [];
/** Set to make the server fail the lookup. */
let failNext = false;

const realUnary = GrpcWebClient.prototype.unary;

beforeAll(() => {
  const stub = ((path: string) => {
    calls.push(path.slice(path.lastIndexOf('/') + 1));
    if (failNext) {
      return Promise.reject(new Error('server down'));
    }
    return Promise.resolve({sources: [{id: 's1', label: 'Server', quality: '', isLive: false, path: []}]});
  }) as unknown as typeof GrpcWebClient.prototype.unary;
  GrpcWebClient.prototype.unary = stub;
});

afterAll(() => {
  GrpcWebClient.prototype.unary = realUnary;
});

beforeEach(() => {
  calls = [];
  failNext = false;
});

const count = (method: string) => calls.filter(c => c === method).length;

describe('GetStreams on the same title', () => {
  it('two calls at once share one round trip, as getDetails does', async () => {
    const [a, b] = await Promise.all([
      mycelium.getStreams('plugin-1', 'dedup-concurrent'),
      mycelium.getStreams('plugin-1', 'dedup-concurrent'),
    ]);
    expect(count('GetStreams')).toBe(1);
    expect(a[0].id).toBe('s1');
    expect(b[0].id).toBe('s1');

    // The contrast inside core: the same two calls on GetDetails.
    await Promise.all([
      mycelium.getDetails('plugin-1', 'dedup-details'),
      mycelium.getDetails('plugin-1', 'dedup-details'),
    ]);
    expect(count('GetDetails')).toBe(1);
  });

  it('reopening the details page does not restart the lookup', async () => {
    await mycelium.getStreams('plugin-1', 'reopen');
    await mycelium.getStreams('plugin-1', 'reopen');
    expect(count('GetStreams')).toBe(1);
  });

  it('the answer stops being shared once it is old', async () => {
    const now = jest.spyOn(Date, 'now');
    let t = Date.now();
    now.mockImplementation(() => t);
    try {
      await mycelium.getStreams('plugin-1', 'stale');
      t += 120_000;
      await mycelium.getStreams('plugin-1', 'stale');
    } finally {
      now.mockRestore();
    }
    expect(count('GetStreams')).toBe(2);
  });

  it('a failed lookup is not remembered: the retry really goes out', async () => {
    failNext = true;
    await expect(mycelium.getStreams('plugin-1', 'failed')).rejects.toThrow('server down');
    failNext = false;
    await mycelium.getStreams('plugin-1', 'failed');
    expect(count('GetStreams')).toBe(2);
  });
});
