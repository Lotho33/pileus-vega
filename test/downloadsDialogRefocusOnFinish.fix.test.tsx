// Regression (audit MEDIA 2): l'aim del focus dentro ActionDialog ha deps [],
// quindi scatta solo al mount. Con un download in preparazione il dialog punta
// su «Annulla download»; quando il poll (che continua con la finestra aperta)
// lo porta a «Pronto», quel pulsante viene smontato e nascono «Guarda» ed
// «Elimina»: nessun nuovo aim e il focusToken della pagina non cambia
// (data è già true, refocus è fermo). Il D-pad resta su un pulsante
// distrutto dentro un TVFocusGuideView con trapFocus* su tutti e quattro i lati.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {DownloadInfo, ListDownloadsResponse} from '../src/gen/media';

const mockList = jest.fn();
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {listDownloads: () => mockList(), cancelDownload: () => Promise.resolve({})},
}));

// focusSoon riceve un getter: il target è ciò che `first.current` vale quando
// l'effect gira.
const mockAims: Array<() => unknown> = [];
jest.mock('../src/core/focus', () => {
  const actual = jest.requireActual('../src/core/focus');
  return {
    __esModule: true,
    ...actual,
    focusSoon: (get: () => unknown) => (mockAims.push(get), () => {}),
  };
});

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
const finished = ListDownloadsResponse.fromPartial({
  downloads: [
    DownloadInfo.fromPartial({
      downloadId: 'd1',
      pluginId: 'p',
      title: 'Lorem',
      status: 'completed',
      fileUrl: 'https://node.example/d/lorem.mkv?sig=1',
      fileBytes: 4096,
    }),
  ],
});

describe('Download: il dialog riarma il focus quando il download finisce', () => {
  let tree!: TestRenderer.ReactTestRenderer;

  /** La caption del controllo cui un aim punta. */
  const aimedLabel = (get: () => unknown) => {
    const t = get() as {props?: {accessibilityLabel?: string}} | null;
    return t?.props?.accessibilityLabel ?? null;
  };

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
    mockAims.length = 0;
    mockList.mockClear();
    mockList.mockResolvedValue(preparing);
    jest.useFakeTimers();
    act(() => {
      tree = TestRenderer.create(<DownloadsPage onPlay={() => {}} focusToken={0} />);
    });
    act(() => {
      jest.advanceTimersByTime(0);
    });
    await act(async () => {});
    tap('Lorem'); // il dialog si apre sul download in preparazione
  });

  afterEach(() => {
    act(() => {
      tree.unmount();
    });
    jest.useRealTimers();
  });

  it('il download in preparazione punta su «Annulla download»', () => {
    expect(mockAims.length).toBeGreaterThan(0);
    expect(aimedLabel(mockAims[mockAims.length - 1])).toBe('Annulla download');
  });

  it('il poll che porta a «Pronto» riarma il focus sul nuovo pulsante', async () => {
    expect(aimedLabel(mockAims[mockAims.length - 1])).toBe('Annulla download');

    const aimsAtOpen = mockAims.length;
    mockList.mockResolvedValue(finished);
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    await act(async () => {});

    // La finestra segue la lista viva: «Annulla download» è gone.
    expect(buttons()).toContain('Guarda');
    expect(buttons()).not.toContain('Annulla download');
    // …e il focus viene riprogrammato su ciò che è rimasto al suo posto.
    const fresh = mockAims.slice(aimsAtOpen);
    expect(fresh.length).toBeGreaterThan(0);
    expect(fresh.map(aimedLabel)).toContain('Guarda');
  });
});