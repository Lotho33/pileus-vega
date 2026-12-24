// Regression (audit M1: «Scarica la stagione» blocca la dialog per N GetStreams
// in serie): startBatch resolved every episode's GetStreams one after another
// and sent the single CreateDownloads only once the last one answered, so a
// season of dozens left the dialog frozen on the busy button for the whole
// serial wait with nothing created in between. The lookups now run a chunk at a
// time; CreateDownloads still goes once, with the same items in the same order,
// minus the episodes without a source.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// ── the server ────────────────────────────────────────────────────────────
const N = 32; // episodes in the season
const LOOKUP_MS = 60; // one GetStreams round-trip
const FAILED = 'e7'; // an episode whose lookup fails: no source at all

const mockApi: Record<string, unknown> = {};
jest.mock('../src/core/api', () => ({
  __esModule: true,
  // Lazy: the trap runs on property access, after the mock vars exist.
  mycelium: new Proxy({} as Record<string, unknown>, {get: (_t, k) => mockApi[String(k)]}),
}));

// The dialog registers Back; the stand-in only has to hand out a subscription.
const mockBacks: Array<() => boolean> = [];
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useKeplerBackHandler: () => ({
      addEventListener: (_: string, fn: () => boolean) => {
        mockBacks.push(fn);
        return {
          remove: () => {
            const i = mockBacks.indexOf(fn);
            if (i !== -1) {
              mockBacks.splice(i, 1);
            }
          },
        };
      },
    }),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {DownloadDialog} from '../src/downloads/DownloadDialog';
import type {DownloadMeta} from '../src/downloads/batch';
import {DownloadOptionsResponse, DownloadVariant} from '../src/gen/media';

const source = (id: string) => ({id, label: 'ITA', quality: '', isLive: false, path: []});

const episodes: DownloadMeta[] = Array.from({length: N}, (_, i) => ({
  mediaId: `e${i + 1}`,
  parentId: 'show',
  title: `Episodio ${i + 1}`,
  seriesTitle: 'Severance',
  poster: '',
  seasonNumber: 1,
  episodeNumber: i + 1,
}));

const onClose = jest.fn();
const batches: Array<{items: {mediaId: string; streamId: string}[]; variantId: string}> = [];
let lookups = 0;
let inflight = 0;
let peak = 0;
let startedAt = 0;
let createdAt = 0;

const sleep = (ms: number) => new Promise<void>(res => setTimeout(res, ms));

mockApi.creds = {profileId: 'p1'};
mockApi.getDownloadOptions = async () =>
  DownloadOptionsResponse.fromPartial({
    available: true,
    durationSec: 0,
    variants: [
      DownloadVariant.fromPartial({
        id: 'v1',
        width: 1920,
        height: 1080,
        bandwidth: 5000000,
        bandwidthIsPeak: false,
        codecs: 'h264',
        estimatedBytes: 1000000000,
        label: '1080p',
      }),
    ],
    audio: [],
    subtitles: [],
    retentionDays: 0,
  });
mockApi.getStreams = async (_pluginId: string, mediaId: string) => {
  lookups++;
  inflight++;
  peak = Math.max(peak, inflight);
  await sleep(LOOKUP_MS);
  inflight--;
  if (mediaId === FAILED) {
    throw new Error('nessuna fonte');
  }
  return [source(`s-${mediaId}`)];
};
mockApi.createDownloads = async (req: {items: {mediaId: string; streamId: string}[]; variantId: string}) => {
  batches.push(req);
  createdAt = Date.now();
  return {downloads: [], estimatedTotalBytes: 0};
};
mockApi.createDownload = async () => ({});
mockApi.listDownloads = async () => ({downloads: []});

async function mount() {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(
      <DownloadDialog
        pluginId="p"
        sources={[source('s-e1')]}
        meta={episodes[0]}
        batch={[{label: `Tutta la stagione (${N} episodi)`, episodes}]}
        onClose={onClose}
      />,
    );
  });
  await act(async () => {}); // GetDownloadOptions lands, "Scarica N" is live
  return r;
}

function press(r: TestRenderer.ReactTestRenderer, label: string) {
  const b = r.root.findAll(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function')[0];
  act(() => {
    b.props.onPress();
  });
}

/** «Episodi» › «Tutta la stagione»: the whole season, not just this episode. */
function pickSeason(r: TestRenderer.ReactTestRenderer) {
  press(r, 'Episodi');
}

async function waitFor(done: () => boolean, ms: number) {
  const t0 = Date.now();
  while (!done() && Date.now() - t0 < ms) {
    await act(async () => {
      await sleep(20);
    });
  }
}

/** Press «Scarica N» and wait for the one CreateDownloads it ends with. */
async function downloadSeason(r: TestRenderer.ReactTestRenderer) {
  pickSeason(r);
  startedAt = Date.now();
  press(r, `Scarica ${N}`);
  // The lookups keep going after the dialog is gone, so every test waits its
  // own chain out instead of leaving one running into the next.
  await waitFor(() => batches.length === 1, 10000);
  expect(batches).toHaveLength(1);
}

describe('«Scarica la stagione» does not freeze on a serial chain of GetStreams', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    batches.length = 0;
    lookups = 0;
    inflight = 0;
    peak = 0;
    startedAt = 0;
    createdAt = 0;
  });

  it('looks the episodes up together, not one after another', async () => {
    const r = await mount();
    await downloadSeason(r);
    // One GetStreams at a time is the freeze the audit reported: nothing is
    // created until the last of them answers.
    expect(peak).toBeGreaterThan(1);
    expect(lookups).toBe(N - 1);
    await act(async () => r.unmount());
  });

  it('still sends one CreateDownloads with every episode, in order', async () => {
    const r = await mount();
    await downloadSeason(r);
    expect(batches[0].items.map(i => i.mediaId)).toEqual(
      episodes.filter(e => e.mediaId !== FAILED).map(e => e.mediaId),
    );
    // The episode already open keeps its own source; the rest are the source
    // picked by label, and the one whose lookup failed is left out.
    expect(batches[0].items.map(i => i.streamId)).toEqual(batches[0].items.map(i => `s-${i.mediaId}`));
    expect(batches[0].items.some(i => i.mediaId === FAILED)).toBe(false);
    expect(batches[0].variantId).toBe('v1');
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => r.unmount());
  });

  it('does not make the user wait for the whole serial chain', async () => {
    const r = await mount();
    await downloadSeason(r);
    // One GetStreams per episode back to back is (N-1) round-trips; a chunk at
    // a time is a fraction of that.
    expect(createdAt).toBeGreaterThan(0);
    expect(createdAt - startedAt).toBeLessThan(((N - 1) * LOOKUP_MS) / 2);
    await act(async () => r.unmount());
  });
});
