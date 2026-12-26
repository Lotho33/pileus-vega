// Regressione (audit): con il server irraggiungibile Impostazioni › Download
// mostra il Note d'errore e il pulsante «Riprova», ma il focus non ci arriva
// mai: `Page` ri-aima solo quando cambia `focusToken`, e il token comprendeva
// `data` ma non `error`. I due aim di focusSoon (0 ms e 60 ms) scattano al
// mount, quando dentro la pagina c'è solo lo Spinner: il ref vale ancora null
// e requestFocus(null) è un no-op. Il D-pad resta fuori dalla pagina e non c'è
// modo di riprovare se non uscendo e rientrando.
//
// Il mock di focusSoon è fedele ai timer (0 ms e 60 ms) e registra il label
// nel momento in cui il timer scatta: un mock che valuta il getter dopo la
// reject non modella questo bug.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {ListDownloadsResponse} from '../src/gen/media';

const mockAims: (string | null)[] = [];
jest.mock('../src/core/focus', () => {
  const actual = jest.requireActual('../src/core/focus');
  return {
    __esModule: true,
    ...actual,
    focusSoon: (get: () => unknown) => {
      const record = () => {
        const t = get() as {props?: {accessibilityLabel?: string}} | null;
        mockAims.push(t?.props?.accessibilityLabel ?? null);
      };
      const first = setTimeout(record, 0);
      const again = setTimeout(record, 60);
      return () => {
        clearTimeout(first);
        clearTimeout(again);
      };
    },
  };
});

// Le letture in volo: la loro latenza è l'oggetto del test.
const pending: Array<{resolve: (v: ListDownloadsResponse) => void; reject: (e: unknown) => void}> = [];
const mockList = jest.fn(
  () =>
    new Promise<ListDownloadsResponse>((resolve, reject) => {
      pending.push({resolve, reject});
    }),
);
jest.mock('../src/core/api', () => ({__esModule: true, mycelium: {listDownloads: () => mockList()}}));
jest.mock('../src/state/auth', () => ({
  __esModule: true,
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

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

describe('Impostazioni › Download con il server irraggiungibile', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockList.mockClear();
    pending.length = 0;
    mockAims.length = 0;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('«Riprova» prende il focus quando nasce, dopo la reject', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<DownloadsPage onPlay={() => {}} focusToken={0} />);
    });
    // Al mount dentro la pagina c'è solo lo Spinner: i due aim non hanno un target.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(mockAims).toEqual([null, null]);

    // Il server non risponde: la reject arriva molto dopo i 60 ms.
    await act(async () => {
      pending[0].reject(new Error('unreachable'));
      await jest.advanceTimersByTimeAsync(20000);
    });
    // Il re-render con il pulsante è flushato all'uscita di act: lascia
    // girare i timer che l'effetto nuovo ha armato.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(20000);
    });

    const retry = r.root.findAll(
      n => n.props.accessibilityLabel === 'Riprova' && typeof n.props.onPress === 'function',
    );
    expect(retry.length).toBe(1);
    // Il Page ha ri-aimato sul pulsante nato con l'errore.
    expect(mockAims).toContain('Riprova');

    act(() => r.unmount());
  });

  it('premere «Riprova» riscarica la lista', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<DownloadsPage onPlay={() => {}} focusToken={0} />);
    });
    await act(async () => {
      pending[0].reject(new Error('unreachable'));
      await jest.advanceTimersByTimeAsync(200);
    });
    const node = r.root.findAll(
      n => n.props.accessibilityLabel === 'Riprova' && typeof n.props.onPress === 'function',
    )[0];
    act(() => node.props.onPress());
    expect(mockList).toHaveBeenCalledTimes(2);
    act(() => r.unmount());
  });
});
