// L'utente: «quando si rimuove qualcosa dai download dalle impostazioni si
// rimuova anche nei dettagli». La pagina Download rileggeva la lista solo per
// sé: il segno «Scaricato» dei dettagli, aperti sotto, restava fino a 20 s.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {View} from 'react-native';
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
  PopIn: (p: object) => require('react').createElement(require('react-native').View, p),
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
import {DownloadsPage} from '../src/settings/DownloadsPage';

const film = (n: number) =>
  DownloadInfo.fromPartial({
    downloadId: `d${n}`,
    mediaId: `e${n}`,
    pluginId: 'p',
    title: `Film ${n}`,
    status: 'completed',
  });
const withEpisode = ListDownloadsResponse.fromPartial({downloads: [film(1), film(2)]});
const withoutFirst = ListDownloadsResponse.fromPartial({downloads: [film(2)]});

/** What the server says right now: what the user has, or no longer has. */
let server = withEpisode;
const mockList = jest.fn(() => Promise.resolve(server));

const onPress = jest.fn();

// La predicate incontra sia il Pressable sia il suo Text: una per chip.
function chipLabels(r: TestRenderer.ReactTestRenderer, id: string): string[] {
  const labels = r.root
    .findByProps({testID: id})
    .findAll(
      n =>
        typeof n.props.accessibilityLabel === 'string' && ['Scarica', 'Scaricato'].includes(n.props.accessibilityLabel),
    )
    .map(n => n.props.accessibilityLabel as string);
  return [...new Set(labels)];
}

describe('un download eliminato da Impostazioni', () => {
  beforeEach(() => {
    downloadedIndex.reset();
    server = withEpisode;
    mockApi.creds = {profileId: 'p1'};
    mockApi.listDownloads = () => mockList();
    mockApi.deleteDownload = async () => {
      server = withoutFirst;
      return {ok: true};
    };
  });

  it('sparisce subito dai dettagli già aperti, e solo lui', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(
        <>
          <View testID="uno">
            <DownloadChip s={1} pluginId="p" mediaId="e1" onPress={onPress} />
          </View>
          <View testID="due">
            <DownloadChip s={1} pluginId="p" mediaId="e2" onPress={onPress} />
          </View>
          <DownloadsPage onPlay={() => {}} focusToken={0} />
        </>,
      );
    });
    await act(async () => {});
    expect(chipLabels(r, 'uno')).toEqual(['Scaricato']);
    const press = async (label: string) => {
      const n = r.root.findAll(x => x.props?.label === label && typeof x.props.onPress === 'function')[0];
      await act(async () => {
        n.props.onPress();
      });
      await act(async () => {});
    };
    await press('Film 1');
    await press('Elimina');
    // No time has passed.
    expect(chipLabels(r, 'uno')).toEqual(['Scarica']);
    expect(chipLabels(r, 'due')).toEqual(['Scaricato']);
    act(() => r.unmount());
  });
});
