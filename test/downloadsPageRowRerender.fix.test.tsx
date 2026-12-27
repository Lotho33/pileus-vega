// Regressione (audit): con un download in preparazione la pagina si ricarica
// ogni 5 s e, non c being nessuna memo su Row e un onPress nuovo per riga a
// ogni renderata, *tutte* le righe identiche si ri-renderizzano. Una serie da
// 300 episodi sono ~300 Row per tick, cioè ~100 ms di JS ogni 5 s.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {DownloadInfo, ListDownloadsResponse} from '../src/gen/media';

/** Quante volte il Row della pagina è davvero renderizzato. */
let mockRowRenders = 0;
jest.mock('../src/settings/ui', () => {
  const actual = jest.requireActual('../src/settings/ui');
  const R = require('react');
  return {
    __esModule: true,
    ...actual,
    Row: R.forwardRef((props: object, ref: unknown) => {
      mockRowRenders++;
      return R.createElement(actual.Row, {...props, ref});
    }),
  };
});

const ROWS = 60;
const row = (i: number) =>
  DownloadInfo.fromPartial({
    downloadId: `d${i}`,
    mediaId: `m${i}`,
    pluginId: 'p',
    title: `Titolo ${i}`,
    // Uno solo in preparation tiene vivo il poll da 5 s.
    status: i === 0 ? 'running' : 'completed',
    fileBytes: 1000,
  });
// Ogni poll risponde con oggetti nuovi (come una RPC vera): lo stesso objeto
// d'istanza farebbe bail-out in React e nasconderebbe il re-render.
const mockList = jest.fn(() =>
  Promise.resolve(ListDownloadsResponse.fromPartial({downloads: Array.from({length: ROWS}, (_, i) => row(i))})),
);

jest.mock('../src/core/api', () => ({__esModule: true, mycelium: {listDownloads: () => mockList()}}));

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

describe('Download: il poll dei 5 s non ri-renderizza le righe identiche', () => {
  beforeEach(() => {
    mockList.mockClear();
    mockRowRenders = 0;
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('un tick aggiorna la lista senza toccare le righe identiche', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<DownloadsPage onPlay={() => {}} focusToken={0} />);
    });
    await act(async () => {});
    expect(mockList).toHaveBeenCalledTimes(1);
    const atMount = mockRowRenders;
    expect(atMount).toBe(ROWS); // una riga per download

    // Cinque secondi: la lettura risponde con gli stessi download.
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    await act(async () => {});
    expect(mockList).toHaveBeenCalledTimes(2);
    expect(mockRowRenders - atMount).toBe(0);

    act(() => r.unmount());
  });
});
