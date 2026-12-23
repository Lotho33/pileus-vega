// Regression: with ActionDialog open on an episode of the series that is
// open, Back must close the dialog and keep the series. The page's series
// listener depends on the group object, which groupDownloads rebuilds on
// every render, so opening the dialog re-registered it *after* the dialog's
// own listener: Back closed the series instead and left the dialog stuck
// over the main list.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockList = jest.fn();
jest.mock('../src/core/api', () => ({__esModule: true, mycelium: {listDownloads: () => mockList()}}));

// kepler gives Back to the newest handler first and stops at the first one
// that answers true (KeplerBackHandler.js iterates subscriptions backwards),
// so the stand-in keeps that order.
const backs: Array<() => boolean> = [];
const pressBack = () => {
  for (let i = backs.length - 1; i >= 0; i--) {
    if (backs[i]()) {
      return true;
    }
  }
  return false;
};
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({
      addEventListener: (_: string, fn: () => boolean) => {
        backs.push(fn);
        return {
          remove: () => {
            const i = backs.indexOf(fn);
            if (i !== -1) {
              backs.splice(i, 1);
            }
          },
        };
      },
    }),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {DownloadsPage} from '../src/settings/DownloadsPage';
import {DownloadInfo, ListDownloadsResponse} from '../src/gen/media';

const data = ListDownloadsResponse.fromPartial({
  downloads: [
    DownloadInfo.fromPartial({
      downloadId: 'd1',
      mediaId: 'e1',
      pluginId: 'p',
      parentId: 'show',
      seriesTitle: 'Severance',
      title: 'Lorem',
      seasonNumber: 1,
      episodeNumber: 1,
      status: 'completed',
      fileBytes: 1000,
    }),
    DownloadInfo.fromPartial({
      downloadId: 'd2',
      mediaId: 'e2',
      pluginId: 'p',
      parentId: 'show',
      seriesTitle: 'Severance',
      title: 'Ipso',
      seasonNumber: 1,
      episodeNumber: 2,
      status: 'completed',
      fileBytes: 1000,
    }),
  ],
});

describe('Download: Back con il dialog aperto', () => {
  let tree!: TestRenderer.ReactTestRenderer;

  // Every caption on screen (row and button labels, page and dialog titles),
  // so a failure reads as a list of words instead of the whole tree.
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
  const tap = (label: string) => {
    const nodes = tree.root
      .findAll(i => i.props.accessibilityLabel === label && typeof i.props.onPress === 'function')
      .filter(i => typeof i.props.onPress === 'function');
    expect(nodes.length).toBeGreaterThan(0);
    act(() => {
      nodes[0].props.onPress();
    });
  };

  beforeEach(async () => {
    backs.length = 0;
    mockList.mockResolvedValue(data);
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

  it('chiude il dialog e lascia la serie aperta', async () => {
    tap('Severance');
    tap('S1 · E1 — Lorem');
    // The dialog is up on the episode.
    expect(text()).toContain('Elimina');
    expect(text()).toContain('S1 · E2 — Ipso');

    act(() => {
      pressBack();
    });
    await act(async () => {});

    // Back went to the dialog: it is gone, the episode list is still there.
    expect(text()).not.toContain('Elimina');
    expect(text()).toContain('S1 · E1 — Lorem');
    expect(text()).toContain('Severance');

    // And Back still closes the series on the next press.
    act(() => {
      pressBack();
    });
    await act(async () => {});
    expect(text()).not.toContain('S1 · E1 — Lorem');
  });
});