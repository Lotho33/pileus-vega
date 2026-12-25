// Regression (audit M1 + M3, «Scarica la stagione»):
// M1 — gli episodi il cui GetStreams fallisce (o che non hanno la sorgente
// scelta) escono da `items` e non vengono mandati al server, ma
// markRequested riceve *tutti* gli episodi del gruppo: la pagina di quell'
// episodio mostra «Scaricato» con un onPress vuoto e non si può più
// richiederlo, finché una ListDownloads nuova non corregge l'indice.
// M3 — pickSourceByLabel torna la prima sorgente quando la label non c'è,
// così gli episodi che hanno solo ENG vengono scaricati in ENG anche se
// l'utente ha scelto ITA, senza alcun avviso.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// ── the server ────────────────────────────────────────────────────────────
const mockApi: Record<string, unknown> = {};
jest.mock('../src/core/api', () => ({
  __esModule: true,
  // Lazy: the trap runs on property access, after the mock vars exist.
  mycelium: new Proxy({} as Record<string, unknown>, {get: (_t, k) => mockApi[String(k)]}),
}));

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

// babel hoists jest.mock: the array the factory closes over must be named mock*
const mockBacks: Array<() => boolean> = [];

import {DownloadDialog} from '../src/downloads/DownloadDialog';
import type {DownloadMeta} from '../src/downloads/batch';
import {downloadedIndex} from '../src/downloads/downloadedIndex';
import {DownloadOptionsResponse, DownloadVariant, StreamSource} from '../src/gen/media';

const src = (id: string, label: string): StreamSource =>
  StreamSource.fromPartial({id, label, quality: '', isLive: false, path: []});

const ep = (n: number): DownloadMeta => ({
  mediaId: `e${n}`,
  parentId: 'show',
  title: `Episodio ${n}`,
  seriesTitle: 'Severance',
  poster: '',
  seasonNumber: 1,
  episodeNumber: n,
});

const onClose = jest.fn();
const batches: Array<{items: {mediaId: string; streamId: string}[]}> = [];
/** What GetStreams answers per episode (M1: a throw; M3: another language). */
let answer: (mediaId: string) => StreamSource[];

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
mockApi.getStreams = async (_pluginId: string, mediaId: string) => answer(mediaId);
mockApi.createDownloads = async (req: {items: {mediaId: string; streamId: string}[]}) => {
  batches.push(req);
  return {downloads: [], estimatedTotalBytes: 0};
};
mockApi.createDownload = async () => ({});
mockApi.listDownloads = async () => ({downloads: []});

async function mount(sources: StreamSource[], episodes: DownloadMeta[]) {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(
      <DownloadDialog
        pluginId="p"
        sources={sources}
        meta={episodes[0]}
        batch={[{label: `Tutta la stagione (${episodes.length} episodi)`, episodes}]}
        onClose={onClose}
      />,
    );
  });
  await flush();
  return r;
}

async function flush() {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise<void>(res => {
        setTimeout(res, 5);
      });
    });
  }
}

function press(r: TestRenderer.ReactTestRenderer, label: string) {
  const b = r.root.findAll(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function')[0];
  expect(b).toBeTruthy();
  act(() => {
    b.props.onPress();
  });
}

const message = () => (onClose.mock.calls[onClose.mock.calls.length - 1] ?? [])[0] as string;

describe('«Scarica la stagione» e gli episodi che non entrano', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    batches.length = 0;
    downloadedIndex.reset();
    mockApi.creds = {profileId: 'p1'};
  });

  it('marca come «Scaricato» solo gli episodi davvero mandati al server', async () => {
    // e3: il plugin non risponde — nessun episodio creato per lui.
    answer = id => {
      if (id === 'e3') {
        throw new Error('plugin non raggiungibile');
      }
      return [src(`s-${id}`, 'ITA')];
    };
    const episodes = [ep(1), ep(2), ep(3), ep(4), ep(5)];
    const r = await mount([src('s-e1', 'ITA')], episodes);

    press(r, 'Episodi');
    press(r, 'Scarica 5');
    await flush();

    expect(batches[0].items.map(i => i.mediaId)).toEqual(['e1', 'e2', 'e4', 'e5']);
    // Nessun download esiste per e3: la pagina non deve dire «Scaricato».
    expect(downloadedIndex.has('p', 'e3')).toBe(false);
    expect(downloadedIndex.has('p', 'e2')).toBe(true);
    // E il messaggio dice quanti episodi sono rimasti fuori.
    expect(message()).toContain('1 episodio non è stato scaricato');
    await act(async () => r.unmount());
  });

  it('non scarica in un’altra lingua gli episodi senza quella scelta', async () => {
    const episodes = [ep(1), ep(2), ep(3), ep(4)];
    answer = id => (id === 'e2' || id === 'e3' ? [src(`s-${id}`, 'ENG')] : [src(`s-${id}`, 'ITA')]);
    // La dialog è sulla fonte ITA (la prima del selettore «Lingua»).
    const r = await mount([src('s-ita', 'ITA'), src('s-eng', 'ENG')], episodes);

    press(r, 'Episodi');
    press(r, 'Scarica 4');
    await flush();

    // e2/e3 hanno solo ENG: restano fuori invece di partire in ENG.
    expect(batches[0].items.map(i => i.mediaId)).toEqual(['e1', 'e4']);
    expect(batches[0].items.map(i => i.streamId)).toEqual(['s-ita', 's-e4']);
    expect(message()).toContain('2 download');
    expect(message()).toContain('2 episodi non sono stati scaricati');
    await act(async () => r.unmount());
  });
});
