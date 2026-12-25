// Regression (audit A1): con una sola sorgente, mentre GetDownloadOptions è in
// volo la dialog non programma *nessuna* focusSoon — `sources.length > 1` è
// falso e, finché `ready` è falso, il secondo ramo pure. «Annulla» è
// renderizzato ma non viene mai puntato, così il focus resta fuori dallo scrim
// (il motore nativo lo riassegna da solo, cf. core/focus.ts) e i tasti D-pad
// agiscono sulla pagina dietro, con la dialog aperta sopra per i 20 s di
// timeout. Il secondo ramo va reso incondizionato: come ConfirmDialog, che al
// mount punta il suo «Annulla».

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// focusSoon riceve un getter: il target è ciò che il ref vale quando il timer
// gira. Sostituzione completa (nessun timer): il test non dipende dai 0/60 ms.
const mockAims: Array<() => unknown> = [];
jest.mock('../src/core/focus', () => {
  const actual = jest.requireActual('../src/core/focus');
  return {
    __esModule: true,
    ...actual,
    focusSoon: (get: () => unknown) => (mockAims.push(get), () => {}),
  };
});

const mockApi: Record<string, unknown> = {};
jest.mock('../src/core/api', () => ({
  __esModule: true,
  // Lazy: la trappola gira sull'accesso alla proprietà, dopo che le mock vars esistono.
  mycelium: new Proxy({} as Record<string, unknown>, {get: (_t, k) => mockApi[String(k)]}),
}));

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {DownloadDialog} from '../src/downloads/DownloadDialog';
import type {DownloadMeta} from '../src/downloads/batch';
import {DownloadOptionsResponse, DownloadVariant, StreamSource} from '../src/gen/media';

const source = (id: string): StreamSource => ({id, label: 'ITA', quality: '', isLive: false, path: []});

const meta: DownloadMeta = {
  mediaId: 'mv1',
  parentId: '',
  title: 'Blade Runner 2049',
  seriesTitle: '',
  poster: '',
  seasonNumber: 0,
  episodeNumber: 0,
};

const onClose = jest.fn();

/** GetDownloadOptions non risponde finché `settle()` non viene chiamato. */
let settle: () => void = () => {};

const options = DownloadOptionsResponse.fromPartial({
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

/** Il controllo cui l'ultima focusSoon punta, per la sua caption. */
const aimedLabels = (): (string | null)[] =>
  mockAims.map(g => (g() as {props?: {accessibilityLabel?: string}} | null)?.props?.accessibilityLabel ?? null);

function render(sources: StreamSource[]) {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<DownloadDialog pluginId="p" sources={sources} meta={meta} onClose={onClose} />);
  });
  return r;
}

function hasButton(r: TestRenderer.ReactTestRenderer, label: string) {
  return r.root.findAll(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function').length > 0;
}

describe('la dialog «Scarica» porta il focus dentro di sé anche mentre carica', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAims.length = 0;
    mockApi.creds = {profileId: 'p1'};
    mockApi.getDownloadOptions = () =>
      new Promise<DownloadOptionsResponse>(res => {
        settle = () => res(options);
      });
  });

  it('una sola sorgente: con le opzioni in volo il focus parte da «Annulla»', () => {
    const r = render([source('s1')]);
    // lo spinner è l'unico contenuto, ma «Annulla» c'è già ed è puntabile
    expect(hasButton(r, 'Annulla')).toBe(true);
    expect(aimedLabels()).toContain('Annulla');
    act(() => r.unmount());
  });

  it('quando le opzioni arrivano il focus passa alla prima riga della dialog', async () => {
    const r = render([source('s1')]);
    expect(aimedLabels()).toContain('Annulla');
    await act(async () => settle());
    expect(aimedLabels()).toContain('Qualità');
    act(() => r.unmount());
  });

  it('con due sorgenti la riga «Lingua» era già puntata durante il caricamento', () => {
    const r = render([source('s1'), source('s2')]);
    expect(aimedLabels()).toContain('Lingua');
    act(() => r.unmount());
  });
});