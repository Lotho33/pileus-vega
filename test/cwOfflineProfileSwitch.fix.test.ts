// The offline queue is stored per profile and replayed with whatever profile
// is active on the client: a profile switch in the middle of a flush (or of a
// write that fails offline) must not send, or dequeue, the old profile's ops
// under the new profile's x-profile-id.
import {mycelium} from '../src/core/api';
import {CwQueuedOp, flushCwOffline, queuedOps, resetCwOffline, updateProgress} from '../src/core/cwOffline';
import {GrpcError, GrpcStatus} from '../src/core/grpcWeb';

const down = () => new GrpcError(GrpcStatus.UNAVAILABLE, 'down');
// The header the server reads the write against.
const as = () => `@${mycelium.creds.profileId}`;

describe('a profile switch while the offline queue is in flight', () => {
  let sent: string[];

  beforeEach(() => {
    sent = [];
    resetCwOffline();
    mycelium.creds.profileId = 'A';
    jest.spyOn(mycelium, 'updateProgress').mockImplementation(async (r, replay) => {
      sent.push(`u ${r.mediaId}${replay ? ' replay' : ''}${as()}`);
      if (sent.length === 1) {
        // The user picks another profile while the first RPC is still in flight.
        mycelium.setProfile('B');
        await Promise.resolve();
      }
      return {playbackElsewhere: false} as never;
    });
    jest.spyOn(mycelium, 'deleteProgress').mockImplementation(async (_p, m) => {
      sent.push(`d ${m}${as()}`);
      return {} as never;
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    mycelium.creds.profileId = '';
  });

  const twoOps: Record<string, CwQueuedOp[]> = {
    A: [
      {k: 'u', r: {pluginId: 'p', mediaId: 'a', currentPosition: 10}},
      {k: 'd', p: 'p', m: 'b'},
    ],
  };

  test('the rest of the queue is not sent under the new profile', async () => {
    resetCwOffline(twoOps);
    await flushCwOffline();
    expect(sent).toEqual(['u a replay@A']);
    mycelium.setProfile('A');
    expect(queuedOps()).toEqual([{k: 'd', p: 'p', m: 'b'}]);
  });

  test('a write that fails offline is queued under the profile that made it', async () => {
    jest.spyOn(mycelium, 'updateProgress').mockImplementation(async () => {
      mycelium.setProfile('B');
      throw down();
    });
    expect(await updateProgress({pluginId: 'p', mediaId: 'a', currentPosition: 10})).toBeNull();
    expect(queuedOps()).toEqual([]);
    mycelium.setProfile('A');
    expect(queuedOps()).toEqual([{k: 'u', r: {pluginId: 'p', mediaId: 'a', currentPosition: 10}}]);
  });
});