// Regression: Back (o «Annulla») durante «Scarica la stagione» non annulla
// nulla. Il dialog si chiude subito, ma il ciclo dei GetStreams e il
// CreateDownloads finale vanno avanti: la stagione è creata sul server
// (quota + banda) e start() richiama onClose(msg) una seconda volta, così il
// caller mostra «…download avviati» e sposta di nuovo il focus su una pagina
// che non ha più il dialog.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// ── the server ────────────────────────────────────────────────────────────
const N = 12; // episodes in the season; the chunk is 6, so 5 lookups park

const mockApi: Record<string, unknown> = {};
jest.mock('../src/core/api', () => ({
  __esModule: true,
  // Lazy: the trap runs on property access, after the mock vars exist.
  mycelium: new Proxy({} as Record<string, unknown>, {get: (_t, k) => mockApi[String(k)]}),
}));

const mockMarkRequested = jest.fn();
jest.mock('../src/downloads/downloadedIndex', () => ({
  __esModule: true,
  downloadedIndex: {markRequested: (...a: unknown[]) => mockMarkRequested(...a)},
}));

// kepler gives Back to the newest handler first (LIFO).
const backs: Array<() => boolean> = [];
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useKeplerBackHandler: () => ({
      addEventListener: (_: string, fn: () => boolean) => {
        backs.push(fn);
        return {
          remove: () => {
            const i = backs.indexOf(fn);
            if (i !== -1) {
              backs.splice(i, 1);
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
/** The lookups of the chunk in flight, released by hand. */
const parked: Array<() => void> = [];
let lookups = 0;
let created = 0;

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
        estimatedBytes: 1000000,
        label: '1080p',
      }),
    ],
    audio: [],
    subtitles: [],
    retentionDays: 0,
  });
mockApi.getStreams = (_pluginId: string, mediaId: string) => {
  lookups++;
  return new Promise(resolve => {
    parked.push(() => resolve([source(`s-${mediaId}`)]));
  });
};
mockApi.createDownloads = async () => {
  created++;
  return {downloads: [], estimatedTotalBytes: 0};
};
mockApi.createDownload = async () => ({});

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
  await act(async () => {}); // GetDownloadOptions lands, «Scarica N» is live
  return r;
}

function press(r: TestRenderer.ReactTestRenderer, label: string) {
  const b = r.root.findAll(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function')[0];
  expect(b).toBeTruthy();
  act(() => {
    b.props.onPress();
  });
}

const pressBack = () => {
  for (let i = backs.length - 1; i >= 0; i--) {
    if (backs[i]()) {
      return;
    }
  }
};

/** «Episodi» › «Tutta la stagione», then «Scarica N»: the first chunk parks. */
async function downloadSeason(r: TestRenderer.ReactTestRenderer) {
  press(r, 'Episodi');
  press(r, `Scarica ${N}`);
  expect(parked.length).toBe(5); // chunk of 6 less the episode already open
}

/**
 * Let the lookups answer, chunk after chunk, until the chain stops asking for
 * more: a single release would leave the next chunk parked forever, which
 * would hide the CreateDownloads the bug sends.
 */
async function drain() {
  for (let i = 0; i < 20 && parked.length; i++) {
    await act(async () => {
      parked.splice(0).forEach(f => f());
    });
  }
  await act(async () => {});
}

/** The dialog is gone; now let the lookups that are still in flight answer. */
async function cancelAndDrain(r: TestRenderer.ReactTestRenderer) {
  await act(async () => {
    r.unmount(); // what the caller does with onClose()
  });
  await drain();
}

describe('«Scarica la stagione»: Back / «Annulla» annullano davvero', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    parked.length = 0;
    lookups = 0;
    created = 0;
  });

  it('Back a metà catena non crea la stagione e non richiama onClose', async () => {
    const r = await mount();
    await downloadSeason(r);
    act(() => {
      pressBack();
    });
    // The dialog closed at once, as the user expects.
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith();

    await cancelAndDrain(r);

    // Nothing more is asked of the server, and no second onClose(msg) reaches
    // the caller (a message and a focus jump on a page with no dialog).
    expect(lookups).toBe(5);
    expect(created).toBe(0);
    expect(mockMarkRequested).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('«Annulla» a metà catena non crea la stagione', async () => {
    const r = await mount();
    await downloadSeason(r);
    press(r, 'Annulla');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith();

    await cancelAndDrain(r);

    expect(created).toBe(0);
    expect(mockMarkRequested).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('col dialog aperto fino in fondo la stagione è ancora creata', async () => {
    const r = await mount();
    await downloadSeason(r);
    // Let the whole chain run: the guard must not stop a download nobody
    // cancelled.
    await drain();
    expect(created).toBe(1);
    expect(mockMarkRequested).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith(expect.stringContaining('download'));
    await act(async () => r.unmount());
  });
});