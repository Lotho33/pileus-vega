// The server keeps one Continue Watching row per series (`parentId`), so a
// write for one episode supersedes a pending write for another episode of the
// same series. The queue must dedupe on that identity too, not just on
// `mediaId`, or an older offline write replays after a newer online one and
// rolls the series back to the earlier episode.
import {mycelium} from '../src/core/api';
import {
  CwQueuedOp,
  flushCwOffline,
  overlayQueued,
  queuedOps,
  resetCwOffline,
  updateProgress,
  withDelete,
  withUpdate,
  withoutSuperseded,
} from '../src/core/cwOffline';
import {GrpcError, GrpcStatus} from '../src/core/grpcWeb';

const down = () => new GrpcError(GrpcStatus.UNAVAILABLE, 'down');
// One server row per series: the key is what the server keys the row by.
const rowKey = (pluginId: string, parentId: string, mediaId: string) => `${pluginId}/${parentId || mediaId}`;

describe('the offline queue knows the series row', () => {
  let online = false;
  let sent: string[];
  let rows: Map<string, {pluginId: string; mediaId: string; position: number}>;

  beforeEach(() => {
    online = false;
    sent = [];
    rows = new Map();
    resetCwOffline();
    mycelium.creds.profileId = 'prof';
    jest.spyOn(mycelium, 'updateProgress').mockImplementation(async (req, replay) => {
      if (!online) {
        throw down();
      }
      const r = req as {pluginId?: string; mediaId?: string; parentId?: string; currentPosition?: number};
      sent.push(`u ${r.mediaId} ${r.currentPosition}${replay ? ' replay' : ''}`);
      rows.set(rowKey(r.pluginId ?? '', r.parentId ?? '', r.mediaId ?? ''), {
        pluginId: r.pluginId ?? '',
        mediaId: r.mediaId ?? '',
        position: r.currentPosition ?? 0,
      });
      return {playbackElsewhere: false} as never;
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    mycelium.creds.profileId = '';
  });

  test('withoutSuperseded drops a pending write for another episode of the series', () => {
    const ops: CwQueuedOp[] = [{k: 'u', r: {pluginId: 'p', mediaId: 'e1', parentId: 'show', currentPosition: 10}}];
    expect(withoutSuperseded(ops, 'p', 'e2', 'show')).toEqual([]);
    // another series, and a movie row (no parentId): only the mediaId matches
    expect(withoutSuperseded(ops, 'p', 'e2', 'other')).toEqual(ops);
    expect(withoutSuperseded([{k: 'u', r: {pluginId: 'p', mediaId: 'e1'}}], 'p', 'e1', '')).toEqual([]);
  });

  test('one queued write per series, the latest', () => {
    let ops = withUpdate([], {pluginId: 'p', mediaId: 'e1', parentId: 'show', currentPosition: 10});
    ops = withUpdate(ops, {pluginId: 'p', mediaId: 'e2', parentId: 'show', currentPosition: 600});
    expect(ops).toEqual([{k: 'u', r: {pluginId: 'p', mediaId: 'e2', parentId: 'show', currentPosition: 600}}]);
    // a movie of the same plugin is a different row
    ops = withUpdate(ops, {pluginId: 'p', mediaId: 'movie', currentPosition: 30});
    expect(ops.map(o => (o.k === 'u' ? o.r.mediaId : o.k))).toEqual(['e2', 'movie']);
  });

  test('an offline write for episode 1 does not roll the series back after episode 2', async () => {
    expect(await updateProgress({pluginId: 'p', mediaId: 'e1', parentId: 'show', currentPosition: 10})).toBeNull();
    online = true;
    await updateProgress({pluginId: 'p', mediaId: 'e2', parentId: 'show', currentPosition: 600});
    await flushCwOffline();
    expect(sent).toEqual(['u e2 600']);
    expect(queuedOps()).toEqual([]);
    expect(rows.get('p/show')).toEqual({pluginId: 'p', mediaId: 'e2', position: 600});
  });

  test('the roll-forward cleanup of the previous episode is still queued', async () => {
    let ops = withUpdate([], {pluginId: 'p', mediaId: 'e1', parentId: 'show', currentPosition: 10});
    ops = withUpdate(ops, {pluginId: 'p', mediaId: 'e2', parentId: 'show', currentPosition: 600});
    ops = withDelete(ops, 'p', 'e1');
    expect(ops.map(o => (o.k === 'u' ? `u ${o.r.mediaId}` : o.k === 'd' ? `d ${o.m}` : o.k))).toEqual(['u e2', 'd e1']);
    expect(overlayQueued([], ops).map(i => i.mediaId)).toEqual(['e2']);
  });
});
