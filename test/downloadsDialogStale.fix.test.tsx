// Regressione (audit MEDIA 3): la finestra d'azione di Impostazioni › Download
// lavora sullo snapshot `open` della pressione, mentre il poll da REFRESH_MS
// rimpiazza `data` (e `covered` è falso con la finestra aperta, quindi il poll
// continua). Un download in preparazione che finisce sul server lascia la riga
// dietro la finestra su «Pronto» ma la finestra ferma su «Preparazione 30%» con
// «Annulla download» (CancelDownload su un download già concluso) e mai
// «Guarda»: l'utente deve chiudere e riaprire.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {DownloadInfo, ListDownloadsResponse} from '../src/gen/media';
import type {PlayRequest} from '../src/player/session';

const mockList = jest.fn();
const mockCancel = jest.fn();
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {
    listDownloads: () => mockList(),
    cancelDownload: (id: string) => mockCancel(id),
  },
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

import {DownloadsPage} from '../src/settings/DownloadsPage';

const FILE_URL = 'https://node.example/d/lorem.mkv?sig=1';

// In preparation: while it is, the list stays fresh (the poll runs).
const preparing = ListDownloadsResponse.fromPartial({
  downloads: [
    DownloadInfo.fromPartial({
      downloadId: 'd1',
      pluginId: 'p',
      title: 'Lorem',
      status: 'running',
      progress: 0.3,
      estimatedBytes: 1000,
    }),
  ],
});
// The same download, finished on the server.
const finished = ListDownloadsResponse.fromPartial({
  downloads: [
    DownloadInfo.fromPartial({
      downloadId: 'd1',
      pluginId: 'p',
      title: 'Lorem',
      status: 'completed',
      fileUrl: FILE_URL,
      fileBytes: 4096,
    }),
  ],
});

describe("Download: la finestra d'azione segue la lista viva", () => {
  let tree!: TestRenderer.ReactTestRenderer;
  let plays: PlayRequest[] = [];

  /** The dialog's buttons, by caption. */
  const buttons = () =>
    tree.root
      .findAll(i => i.props.accessibilityRole === 'button' && typeof i.props.onPress === 'function')
      .map(i => i.props.accessibilityLabel as string);

  const tap = (label: string) => {
    const nodes = tree.root.findAll(i => i.props.accessibilityLabel === label && typeof i.props.onPress === 'function');
    expect(nodes.length).toBeGreaterThan(0);
    act(() => {
      nodes[0].props.onPress();
    });
  };

  beforeEach(async () => {
    plays = [];
    mockList.mockClear();
    mockCancel.mockClear();
    mockList.mockResolvedValue(preparing);
    jest.useFakeTimers();
    act(() => {
      tree = TestRenderer.create(<DownloadsPage onPlay={r => plays.push(r)} focusToken={0} />);
    });
    await act(async () => {});
    tap('Lorem'); // la finestra si apre sul download in preparazione
    expect(buttons()).toContain('Annulla download');
    expect(buttons()).not.toContain('Guarda');

    // The server finishes it: the next tick brings the new list in.
    mockList.mockResolvedValue(finished);
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    await act(async () => {});
  });

  afterEach(() => {
    act(() => {
      tree.unmount();
    });
    jest.useRealTimers();
  });

  it('il poll aggiorna la riga dietro: qui la lista è «Pronto»', () => {
    expect(mockList.mock.calls.length).toBeGreaterThan(1);
    expect(
      tree.root.findAll(i => typeof i.props.children === 'string' && i.props.children.includes('Pronto')).length,
    ).toBeGreaterThan(0);
  });

  it('la finestra passa a «Guarda» e non offre più «Annulla download»', () => {
    expect(buttons()).toContain('Guarda');
    expect(buttons()).not.toContain('Annulla download');
  });

  it('«Guarda» della finestra aggiornata riproduce il file finito', () => {
    tap('Guarda');
    expect(plays).toHaveLength(1);
    expect(plays[0].directUrl).toBe(FILE_URL);
    expect(mockCancel).not.toHaveBeenCalled();
  });
});