// Regression: «Elimina» (o «Annulla download») che il server rifiuta non
// lascia nessun messaggio a schermo. act() scrive l'errore dell'azione con
// setError(e) e poi richiama load(), il cui ramo di successo azzera lo stesso
// setError con setError(''): il motivo del rifiuto è cancellato prima che
// l'utente lo legga — su una TV non ci sono log, il pulsante sembra morto.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {DownloadInfo, ListDownloadsResponse} from '../src/gen/media';

const data = ListDownloadsResponse.fromPartial({
  downloads: [
    DownloadInfo.fromPartial({
      downloadId: 'd1',
      mediaId: 'e1',
      pluginId: 'p',
      title: 'Lorem',
      status: 'completed', // not cancellable: the row offers «Elimina»
      fileBytes: 1000,
    }),
  ],
});

// The reload act() starts after the action: held so the test decides when the
// load that wipes the message lands.
const held: Array<() => void> = [];
let hold = false;
const mockList = jest.fn(() =>
  hold
    ? new Promise<ListDownloadsResponse>(res => {
        held.push(() => res(data));
      })
    : Promise.resolve(data),
);
const mockDelete = jest.fn();
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {
    listDownloads: () => mockList(),
    deleteDownload: (id: string) => mockDelete(id),
  },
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

describe('Download: il rifiuto di «Elimina» resta a schermo', () => {
  let tree!: TestRenderer.ReactTestRenderer;

  // Every caption on screen (row labels, button labels, notes), so a failure
  // reads as a list of words instead of the whole tree.
  const text = () => {
    const out: string[] = [];
    const walk = (i: TestRenderer.ReactTestInstance) => {
      if (typeof i.props.accessibilityLabel === 'string') {
        out.push(i.props.accessibilityLabel);
      }
      for (const c of i.children) {
        if (typeof c === 'string') {
          out.push(c);
        } else {
          walk(c);
        }
      }
    };
    walk(tree.root);
    return out.join(' | ');
  };
  const tap = async (label: string) => {
    const node = tree.root
      .findAll(i => i.props.accessibilityLabel === label && typeof i.props.onPress === 'function')[0];
    expect(node).toBeTruthy();
    await act(async () => {
      node.props.onPress();
    });
  };

  beforeEach(async () => {
    hold = false;
    held.length = 0;
    mockList.mockClear();
    mockDelete.mockReset();
    await act(async () => {
      tree = TestRenderer.create(<DownloadsPage onPlay={() => {}} focusToken={0} />);
    });
    expect(text()).toContain('Lorem'); // the list is up
  });

  afterEach(() => {
    act(() => {
      tree.unmount();
    });
  });

  it('il motivo del rifiuto non è cancellato dal reload che act() lancia', async () => {
    mockDelete.mockRejectedValue(new Error('quota piena'));
    hold = true;
    await tap('Lorem'); // the dialog opens on the download
    expect(text()).toContain('Elimina');
    await tap('Elimina');
    expect(mockDelete).toHaveBeenCalledTimes(1);
    expect(text()).toContain('quota piena');

    // The reload act() asked for answers: its success branch used to run
    // setError('') and take the message away with it.
    const answers = held.splice(0);
    await act(async () => {
      answers.forEach(f => f());
    });
    expect(mockList).toHaveBeenCalledTimes(2); // the reload really landed
    expect(text()).toContain('Lorem'); // the row is still there
    expect(text()).toContain('quota piena');
  });
});