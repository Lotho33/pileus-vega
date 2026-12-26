// Regressione (audit 4): un primo caricamento fallito (server irraggiungibile
// o plugin spento) lasciava Impostazioni › Download con solo il Note d'errore:
// nessun controllo focusabile dentro la pagina (il D-pad non ci entra) e
// nessun modo di riprovare — l'utente deve uscire e rientrare. Va
// renderizzato un «Riprova» che prende il focus e richiama load.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {DownloadInfo, ListDownloadsResponse} from '../src/gen/media';

// focusSoon riceve un getter: il target è ciò che il ref vale quando il timer
// gira. Nessun timer reale: il test non dipende dai 0/60 ms.
const mockAims: Array<() => unknown> = [];
jest.mock('../src/core/focus', () => {
  const actual = jest.requireActual('../src/core/focus');
  return {
    __esModule: true,
    ...actual,
    focusSoon: (get: () => unknown) => (mockAims.push(get), () => {}),
  };
});

const DATA = ListDownloadsResponse.fromPartial({
  downloads: [
    DownloadInfo.fromPartial({downloadId: 'd1', mediaId: 'e1', pluginId: 'p', title: 'Lorem', status: 'completed'}),
  ],
});

/** True: ListDownloads rigetta (il primo caricamento fallisce). */
let mockFail = false;
const mockList = jest.fn(() => (mockFail ? Promise.reject(new Error('unreachable')) : Promise.resolve(DATA)));

jest.mock('../src/core/api', () => ({__esModule: true, mycelium: {listDownloads: () => mockList()}}));

// Motion reale = Animated.loop che lascia i timer vivi dopo il teardown.
jest.mock('../src/components/Motion', () => ({
  __esModule: true,
  FocusTint: () => null,
  useFocusScale: (_on: boolean, s: number) => s,
  PAGE_IN_MS: 0,
  PopIn: (p: object) => require('react').createElement(require('react-native').View, p),
  FadeIn: (p: object) => require('react').createElement(require('react-native').View, p),
}));

jest.mock('../src/components/Spinner', () => ({
  __esModule: true,
  Spinner: () => require('react').createElement(require('react-native').View, {accessibilityLabel: 'Caricamento'}),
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

import {DownloadsPage} from '../src/settings/DownloadsPage';

const aimedLabels = (): (string | null)[] =>
  mockAims.map(g => (g() as {props?: {accessibilityLabel?: string}} | null)?.props?.accessibilityLabel ?? null);

async function mountPage() {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<DownloadsPage onPlay={() => {}} focusToken={0} />);
  });
  // Lascia finire la lettura iniziale (che rigetta).
  await act(async () => {});
  return r;
}

function buttons(r: TestRenderer.ReactTestRenderer): string[] {
  return [
    ...new Set(
      r.root
        .findAll(n => typeof n.props.accessibilityLabel === 'string' && typeof n.props.onPress === 'function')
        .map(n => n.props.accessibilityLabel as string),
    ),
  ];
}

describe('Impostazioni › Download con un primo caricamento fallito', () => {
  beforeEach(() => {
    mockFail = true;
    mockList.mockClear();
    mockAims.length = 0;
  });

  it('c’è un «Riprova» focusabile dentro la pagina', async () => {
    const r = await mountPage();
    expect(buttons(r)).toContain('Riprova');
    // Il ref del Page punta dentro la pagina: il D-pad ci entra.
    expect(aimedLabels()).toContain('Riprova');
    act(() => r.unmount());
  });

  it('premere «Riprova» richiama ListDownloads e mostra la lista', async () => {
    const r = await mountPage();
    expect(mockList).toHaveBeenCalledTimes(1);
    const node = r.root.findAll(
      n => n.props.accessibilityLabel === 'Riprova' && typeof n.props.onPress === 'function',
    )[0];
    mockFail = false;
    await act(async () => {
      node.props.onPress();
    });
    expect(mockList).toHaveBeenCalledTimes(2);
    expect(buttons(r)).toContain('Lorem');
    act(() => r.unmount());
  });
});
