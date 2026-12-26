// Regressione (audit 3): la pagina dei dettagli resta montata sotto
// Impostazioni, dove un download può essere eliminato dal server.
// `useDownloaded` legge l'indice una sola volta al mount: dopo il
// TTL il chip «Scaricato» (un Pressable focusabile il cui onPress è vuoto)
// non si aggiorna mai, e da quella schermata il download non si può
// rimettere in coda. L'indice va ri-letto a ogni TTL finché il chip è vivo.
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

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  return new Proxy(actual, {
    get: (t, k) =>
      k === 'TVFocusGuideView'
        ? (p: object) => require('react').createElement(actual.View, p)
        : k === 'useKeplerBackHandler'
        ? () => ({addEventListener: () => ({remove: () => {}})})
        : t[k],
  });
});

import {DownloadChip} from '../src/details/Sources';
import {downloadedIndex} from '../src/downloads/downloadedIndex';

const withEpisode = ListDownloadsResponse.fromPartial({
  downloads: [
    DownloadInfo.fromPartial({downloadId: 'd1', mediaId: 'e1', pluginId: 'p', title: 'Lorem', status: 'completed'}),
  ],
});
const empty = ListDownloadsResponse.fromPartial({downloads: []});

/** What the server says right now: what the user has, or no longer has. */
let server = withEpisode;
const mockList = jest.fn(() => Promise.resolve(server));

const onPress = jest.fn();

// La predicate incontra sia il Pressable sia il suo Text: una per chip.
function chipLabels(r: TestRenderer.ReactTestRenderer): string[] {
  const labels = r.root
    .findAll(
      n =>
        typeof n.props.accessibilityLabel === 'string' && ['Scarica', 'Scaricato'].includes(n.props.accessibilityLabel),
    )
    .map(n => n.props.accessibilityLabel as string);
  return [...new Set(labels)];
}

describe('il chip «Scaricato» si aggiorna quando il server perde il download', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    downloadedIndex.reset();
    server = withEpisode;
    mockList.mockClear();
    onPress.mockClear();
    mockApi.creds = {profileId: 'p1'};
    mockApi.listDownloads = () => mockList();
  });
  afterEach(() => {
    jest.useRealTimers();
    downloadedIndex.reset();
  });

  it('dopo il TTL l’indice è ri-letto e il chip torna «Scarica»', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<DownloadChip s={1} pluginId="p" mediaId="e1" onPress={onPress} />);
    });
    await act(async () => {});
    expect(chipLabels(r)).toEqual(['Scaricato']);
    expect(mockList).toHaveBeenCalledTimes(1);

    // Il download è stato eliminato da Impostazioni › Download (la pagina dei
    // dettagli, montata sotto, non si è rimontata).
    server = empty;
    await act(async () => {
      jest.advanceTimersByTime(20000);
    });
    await act(async () => {});
    expect(mockList).toHaveBeenCalledTimes(2);
    expect(chipLabels(r)).toEqual(['Scarica']);

    act(() => r.unmount());
  });

  it('il timer è smontato con la pagina', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<DownloadChip s={1} pluginId="p" mediaId="e1" onPress={onPress} />);
    });
    await act(async () => {});
    act(() => r.unmount());
    await act(async () => {
      jest.advanceTimersByTime(60000);
    });
    expect(mockList).toHaveBeenCalledTimes(1);
  });
});
