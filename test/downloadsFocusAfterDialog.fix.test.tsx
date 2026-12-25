// Regression (audit M2): dopo il dialog delle impostazioni › Download il focus
// torna alla *prima* riga, non a quella da cui il dialog è partito.
// close() aumenta `refocus` ma non ricorda la riga: `lands` resta `i === 0`
// (e dentro una serie `ref={i === 0 ? first : undefined}`), così su una lista
// lunga l'utente perde la posizione ogni volta che chiude un dialog.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockList = jest.fn();
jest.mock('../src/core/api', () => ({__esModule: true, mycelium: {listDownloads: () => mockList()}}));

// focusSoon riceve un getter: il target è ciò che `first.current` vale quando
// l'effect gira. Mockarlo (chiamata sincrona) evita i 0/60 ms del timer.
const mockAims: Array<() => unknown> = [];
jest.mock('../src/core/focus', () => {
  const actual = jest.requireActual('../src/core/focus');
  return {
    __esModule: true,
    ...actual,
    focusSoon: (get: () => unknown) => (mockAims.push(get), actual.focusSoon(get)),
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
import {DownloadInfo, ListDownloadsResponse} from '../src/gen/media';

const movie = (n: number) =>
  DownloadInfo.fromPartial({
    downloadId: `m${n}`,
    mediaId: `mv${n}`,
    pluginId: 'p',
    title: `Movie ${n}`,
    status: 'completed',
    fileUrl: 'http://x/f.mkv',
    fileBytes: 1000,
  });

const episode = (n: number) =>
  DownloadInfo.fromPartial({
    downloadId: `d${n}`,
    mediaId: `e${n}`,
    pluginId: 'p',
    parentId: 'show',
    seriesTitle: 'Severance',
    title: `Ep ${n}`,
    seasonNumber: 1,
    episodeNumber: n,
    status: 'completed',
    fileUrl: 'http://x/f.mkv',
    fileBytes: 1000,
  });

const movies = ListDownloadsResponse.fromPartial({
  downloads: Array.from({length: 6}, (_, i) => movie(i + 1)),
});
const series = ListDownloadsResponse.fromPartial({
  downloads: Array.from({length: 4}, (_, i) => episode(i + 1)),
});

describe('Download: il focus torna alla riga da cui il dialog è partito', () => {
  let tree!: TestRenderer.ReactTestRenderer;

  /** The row the last focusSoon call aims at, by its caption. */
  const aimedLabel = () => {
    expect(mockAims.length).toBeGreaterThan(0);
    const t = mockAims[mockAims.length - 1]() as {props?: {accessibilityLabel?: string}} | null;
    return t?.props?.accessibilityLabel ?? null;
  };

  const tap = (label: string) => {
    const nodes = tree.root.findAll(i => i.props.accessibilityLabel === label && typeof i.props.onPress === 'function');
    expect(nodes.length).toBeGreaterThan(0);
    act(() => {
      nodes[0].props.onPress();
    });
  };

  beforeEach(async () => {
    mockAims.length = 0;
    mockList.mockResolvedValue(movies);
    act(() => {
      tree = TestRenderer.create(<DownloadsPage onPlay={() => {}} focusToken={0} />);
    });
    await act(async () => {});
  });

  afterEach(() => {
    act(() => {
      tree.unmount();
    });
  });

  it('lista piatta: «Chiudi» lascia il focus sulla riga aperta', async () => {
    tap('Movie 4');
    expect(aimedLabel()).toBe('Guarda'); // il dialog si è aperto
    tap('Chiudi');

    expect(aimedLabel()).toBe('Movie 4');
  });

  it("dentro una serie: «Chiudi» lascia il focus sull'episodio aperto", async () => {
    mockList.mockResolvedValue(series);
    act(() => {
      tree.unmount();
    });
    act(() => {
      tree = TestRenderer.create(<DownloadsPage onPlay={() => {}} focusToken={0} />);
    });
    await act(async () => {});
    mockAims.length = 0;

    tap('Severance');
    tap('S1 · E3 — Ep 3');
    tap('Chiudi');

    expect(aimedLabel()).toBe('S1 · E3 — Ep 3');
  });
});
