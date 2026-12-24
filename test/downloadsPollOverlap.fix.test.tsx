// Regressione: con un download ancora in preparazione la lista si ricarica
// ogni 5 s senza attendere la risposta precedente. Su un server più lento del
// tick (disco di rete, plugin che impagina) le richieste si cumulano, e il
// poll continua anche col player aperto sopra le impostazioni.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {DownloadInfo, ListDownloadsResponse} from '../src/gen/media';

const DATA = ListDownloadsResponse.fromPartial({
  downloads: [
    DownloadInfo.fromPartial({
      downloadId: 'd1',
      mediaId: 'e1',
      pluginId: 'p',
      title: 'Lorem',
      status: 'running', // in preparation: keeps the list fresh
    }),
    DownloadInfo.fromPartial({
      downloadId: 'd2',
      mediaId: 'e2',
      pluginId: 'p',
      title: 'Ipso',
      status: 'completed',
      fileBytes: 1000,
    }),
  ],
});

/** True makes the calls hang until released: a server slower than the tick. */
let mockSlow = false;
const held: Array<() => void> = [];
const mockList = jest.fn(() =>
  mockSlow
    ? new Promise<ListDownloadsResponse>(res => {
        held.push(() => res(DATA));
      })
    : Promise.resolve(DATA),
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

describe('Download: il refresh ogni 5 s', () => {
  beforeEach(() => {
    mockSlow = false;
    held.length = 0;
    mockList.mockClear();
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('un tick non parte mentre una lettura è ancora in volo', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<DownloadsPage onPlay={() => {}} focusToken={0} />);
    });
    await act(async () => {});
    expect(mockList).toHaveBeenCalledTimes(1); // la prima risponde: la lista è viva

    mockSlow = true;
    for (let i = 0; i < 6; i++) {
      act(() => {
        jest.advanceTimersByTime(5000);
      });
    }
    // Sei tick su un server che non risponde: la lettura iniziale e una in
    // volo, non sei richieste in coda.
    expect(mockList).toHaveBeenCalledTimes(2);

    // La lettura in volo arriva: il poll riprende.
    const answers = held.splice(0);
    await act(async () => {
      answers.forEach(f => f());
    });
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    await act(async () => {});
    expect(mockList).toHaveBeenCalledTimes(3);

    act(() => {
      r.unmount();
    });
  });

  it('col player aperto sopra le impostazioni non polla', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<DownloadsPage onPlay={() => {}} focusToken={0} covered />);
    });
    await act(async () => {});
    expect(mockList).toHaveBeenCalledTimes(1); // la lettura iniziale, sì

    for (let i = 0; i < 6; i++) {
      act(() => {
        jest.advanceTimersByTime(5000);
      });
    }
    expect(mockList).toHaveBeenCalledTimes(1);

    act(() => {
      r.unmount();
    });
  });
});
