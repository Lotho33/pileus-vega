// Regressione (audit): `useDownloaded` arma un setInterval che ri-lege
// ListDownloads ogni TTL_MS senza nessun gate. La pagina dei dettagli resta
// montata sotto il player (HomeScreen: covered={!!player || !!live}), quindi
// un'ora di riproduzione sono ~180 ListDownloads dietro una schermata che
// l'utente non guarda. Il poll va fermato da `covered` e ripreso quando il
// player si chiude (altrimenti «Scaricato» resta quello dell'andata).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {DownloadInfo, ListDownloadsResponse} from '../src/gen/media';

const mockApi: Record<string, unknown> = {};
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: new Proxy({} as Record<string, unknown>, {get: (_t, k) => mockApi[String(k)]}),
}));

jest.mock('../src/components/Motion', () => ({
  __esModule: true,
  FocusTint: () => null,
  useFocusScale: (_on: boolean, s: number) => s,
}));

jest.mock('../src/state/auth', () => ({
  __esModule: true,
  errorText: (e: unknown) => String(e),
  useAuth: () => ({profile: null}),
}));

import {DownloadChip} from '../src/details/Sources';
import {downloadedIndex} from '../src/downloads/downloadedIndex';

const withEpisode = ListDownloadsResponse.fromPartial({
  downloads: [
    DownloadInfo.fromPartial({downloadId: 'd1', mediaId: 'e1', pluginId: 'p', title: 'Lorem', status: 'completed'}),
  ],
});
const mockList = jest.fn(() => Promise.resolve(withEpisode));

const onPress = jest.fn();

const TTL_MS = 20000;

const chip = (covered?: boolean) => (
  <DownloadChip s={1} pluginId="p" mediaId="e1" onPress={onPress} covered={covered} />
);

/**
 * Un tick del timer dell'indice. Un unico `advanceTimersByTime` da un'ora
 * collasserebbe i 180 tick sulla stessa promise in volo (il gate `loading`),
 * contando 1 richiesta invece di 180.
 */
const tick = async () => {
  await act(async () => {
    jest.advanceTimersByTime(TTL_MS);
  });
};

describe("il poll dell'indice si ferma col player aperto sopra la pagina", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    downloadedIndex.reset();
    mockList.mockClear();
    onPress.mockClear();
    mockApi.creds = {profileId: 'p1'};
    mockApi.listDownloads = () => mockList();
  });
  afterEach(() => {
    jest.useRealTimers();
    downloadedIndex.reset();
  });

  it('a schermo: una ListDownloads ogni TTL_MS', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(chip());
    });
    await act(async () => {});
    expect(mockList).toHaveBeenCalledTimes(1); // al mount

    // Dieci minuti di schermata aperta: 30 tick da TTL_MS = 20 s.
    for (let i = 0; i < 30; i++) {
      await tick();
    }
    expect(mockList).toHaveBeenCalledTimes(31);

    act(() => r.unmount());
  });

  it('col player sopra: nessun tick, e si ri-lege quando si torna indietro', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(chip(true));
    });
    await act(async () => {});
    expect(mockList).toHaveBeenCalledTimes(1); // la prima lettura, sì

    // Un'ora di riproduzione: il chip è coperto, il server non viene interrogato.
    for (let i = 0; i < 30; i++) {
      await tick();
    }
    expect(mockList).toHaveBeenCalledTimes(1);

    // Il player si chiude: l'indice è vecchio di mezz'ora, va ri-letto.
    act(() => {
      r.update(chip(false));
    });
    await act(async () => {});
    expect(mockList).toHaveBeenCalledTimes(2);

    // E il poll riprende.
    for (let i = 0; i < 30; i++) {
      await tick();
    }
    expect(mockList).toHaveBeenCalledTimes(32);

    act(() => r.unmount());
  });
});
