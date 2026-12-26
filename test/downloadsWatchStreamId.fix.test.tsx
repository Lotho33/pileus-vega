// Regression: «Guarda» on a finished download sent the download's *media* id
// in the PlayRequest's streamId slot. Playback worked (directUrl short-circuits
// ResolveStream), but markStarted writes the CW row with mediaId: req.streamId,
// so the row was keyed by an id no source has: a second Home card for the same
// episode, a resume that replays the media id through ResolveStream (which only
// takes plugin_id + stream_id), and no «Riprendi» on the episode page, whose
// matcher compares raw.sources.some(src => src.id === c.mediaId).

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockList = jest.fn();
const mockProgress = jest.fn();
const mockResolve = jest.fn();
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {
    // cwOffline keys its offline queue on the profile.
    creds: {profileId: 'prof-1'},
    listDownloads: () => mockList(),
    updateProgress: (r: Partial<ProgressRequest>) => mockProgress(r),
    resolveStream: (r: unknown) => mockResolve(r),
  },
}));

const backs: Array<() => boolean> = [];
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
import {ContinueWatchingItem, DownloadInfo, ListDownloadsResponse, ProgressRequest} from '../src/gen/media';
import {requestFromCw, resolveWithRetry} from '../src/player/session';
import type {PlayRequest} from '../src/player/session';

const FILE_URL = 'https://node.example/d/lorem.mkv?sig=1';

const data = ListDownloadsResponse.fromPartial({
  downloads: [
    DownloadInfo.fromPartial({
      downloadId: 'd1',
      pluginId: 'p',
      // Two distinct ids, as the server keeps them (DownloadInfo.stream_id = 3,
      // media_id = 4): the stream id is a GetStreams source, the media id the
      // plugin's own item id.
      streamId: 'stream-xyz',
      mediaId: 'media-abc',
      title: 'Lorem',
      status: 'completed',
      fileUrl: FILE_URL,
      fileBytes: 1000,
    }),
  ],
});

describe('Download finito: «Guarda» usa lo stream id', () => {
  let tree!: TestRenderer.ReactTestRenderer;
  let plays: PlayRequest[] = [];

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
    plays = [];
    mockProgress.mockClear();
    mockResolve.mockClear();
    mockResolve.mockResolvedValue({resolvedUrl: 'https://node.example/live.m3u8'});
    mockList.mockResolvedValue(data);
    act(() => {
      tree = TestRenderer.create(<DownloadsPage onPlay={r => plays.push(r)} focusToken={0} />);
    });
    await act(async () => {});
  });

  afterEach(() => {
    act(() => {
      tree.unmount();
    });
  });

  it('il PlayRequest porta lo stream id del download, non il media id', async () => {
    tap('Lorem');
    tap('Guarda');

    expect(plays).toHaveLength(1);
    // The file plays as is: the signed url still goes out.
    expect(plays[0].directUrl).toBe(FILE_URL);
    expect(plays[0].streamId).toBe('stream-xyz');
    expect(plays[0].pluginId).toBe('p');
  });

  it('la card Continue Watching di quel playback si riprende con lo stream id', async () => {
    tap('Lorem');
    tap('Guarda');
    const req = plays[0];

    // What the player writes as the file opens (markStarted → UpdateProgress).
    await act(async () => {
      const {markStarted} = require('../src/player/session');
      await markStarted(req, 3600);
    });
    expect(mockProgress).toHaveBeenCalledTimes(1);
    const written = mockProgress.mock.calls[0][0];
    expect(written.mediaId).toBe('stream-xyz');

    // Resuming that row hands the same id to ResolveStream, which only takes
    // a plugin_id and a stream_id: with the media id there the resolve fails.
    const cw = ContinueWatchingItem.fromPartial({
      pluginId: 'p',
      mediaId: written.mediaId,
      title: 'Lorem',
      progressTime: 120,
    });
    const resumed = requestFromCw(cw);
    expect(resumed.streamId).toBe('stream-xyz');
    await act(async () => {
      await resolveWithRetry(resumed, {isCancelled: () => false});
    });
    expect(mockResolve).toHaveBeenCalledWith(
      expect.objectContaining({pluginId: 'p', streamId: 'stream-xyz', startPositionSec: 120}),
    );
  });
});
