// Regressione (audit): dopo un «Riprova» riuscito il focus resta su un nodo
// già distrutto. `focusToken` vale `(data ? 1 : 0) + (error && !data ? 1 : 0)`:
// nello stato d'errore è 0 + 1 = 1, dopo la lettura riuscita è 1 + 0 = 1. Il
// token non cambia, `Page` non ri-arma focusSoon, il pulsante «Riprova» (che
// aveva il focus) viene smontato e le riga nascono senza che nulla le punti:
// il D-pad resta su un nodo morto (cf. il commento in core/focus.ts: il motore
// nativo riassegna il focus da solo quando una view focusata si smonta).
//
// Il mock di focusSoon è fedele ai timer (0 ms e 60 ms) e registra il label
// nel momento in cui il timer scatta: un mock che conta solo le chiamate
// nasconde se l'aim non ha un bersaglio.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {DownloadInfo, ListDownloadsResponse} from '../src/gen/media';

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

const DATA = ListDownloadsResponse.fromPartial({
  downloads: [
    DownloadInfo.fromPartial({downloadId: 'd1', mediaId: 'e1', pluginId: 'p', title: 'Lorem', status: 'completed'}),
  ],
});

// Le letture in volo: la reject e poi la resolve arrivano quando il test le dice.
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

describe('Impostazioni › Download: il focus dopo un «Riprova» riuscito', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockList.mockClear();
    pending.length = 0;
    mockAims.length = 0;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('la lista che arriva prende il focus al posto di «Riprova» smontato', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<DownloadsPage onPlay={() => {}} focusToken={0} />);
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(mockAims).toEqual([null, null]);

    // Il server non risponde: reject molto dopo i 60 ms del mount.
    await act(async () => {
      pending[0].reject(new Error('unreachable'));
      await jest.advanceTimersByTimeAsync(20000);
    });
    // Il re-render è flushato all'uscita di act: lascia girare gli aim nuovi.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(20000);
    });
    expect(mockAims).toContain('Riprova');
    const aimsOnError = mockAims.length;

    // Il server è su: «Riprova» richiama load, che questa volta risponde.
    const retry = r.root.findAll(
      n => n.props.accessibilityLabel === 'Riprova' && typeof n.props.onPress === 'function',
    )[0];
    await act(async () => {
      retry.props.onPress();
      pending[1].resolve(DATA);
      await jest.advanceTimersByTimeAsync(20000);
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(20000);
    });

    // La lista c'è e «Riprova» è stato smontato: il focus aveva il focus.
    expect(
      r.root.findAll(n => n.props.accessibilityLabel === 'Lorem' && typeof n.props.onPress === 'function').length,
    ).toBe(1);
    expect(r.root.findAll(n => n.props.accessibilityLabel === 'Riprova').length).toBe(0);

    // ...e un aim nuovo è partito sulla riga nata, non restato sul nodo morto.
    expect(mockAims.length).toBeGreaterThan(aimsOnError);
    expect(mockAims[mockAims.length - 1]).toBe('Lorem');

    act(() => r.unmount());
  });
});