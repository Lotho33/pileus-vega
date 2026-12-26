// Regression: a rolled-forward Continue Watching row can carry the bare episode
// id as its mediaId (streamIdForNext falls back to next.id when GetStreams
// fails), but the episode pages only looked for a row whose mediaId was one of
// the sources — so "Riprendi" vanished. In the other direction the matcher took
// any row of another title whose stream id happened to match a source here.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {computeLayout} from '../src/home/layout';

const PLUGIN = 'p';
const EPISODE = 'ep-2';
const SERIES = 's1';
const STREAM = 'st-a';

const mockGetDetails = jest.fn();
const mockGetStreams = jest.fn();
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {
    getDetails: (...a: unknown[]) => mockGetDetails(...a),
    getStreams: (...a: unknown[]) => mockGetStreams(...a),
  },
}));

const mockAuth = {profile: {preferencesJson: ''}};
jest.mock('../src/state/auth', () => ({
  __esModule: true,
  useAuth: () => mockAuth,
  errorText: (e: unknown) => `${e}`,
}));

jest.mock('../src/components/Motion', () => ({
  __esModule: true,
  FocusTint: () => null,
  PopIn: ({children}: any) => children,
  usePresenceLeaving: () => false,
  useFocusScale: () => 1,
  useCurtain: () => ({curtain: null, close: (done: () => void) => done(), dip: () => {}}),
}));

jest.mock('../src/core/warm', () => ({__esModule: true, useWarm: () => undefined}));
jest.mock('../src/downloads/downloadedIndex', () => ({__esModule: true, useDownloaded: () => false}));
jest.mock('../src/downloads/DownloadDialog', () => ({__esModule: true, DownloadDialog: () => null}));

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const R = require('react');
  const noop = () => {};
  const overrides = {
    TVFocusGuideView: (props: any) => R.createElement(actual.View, props),
    useTVEventHandler: noop,
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: noop})}),
    AppState: {currentState: 'active', addEventListener: noop, removeEventListener: noop},
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {
    get(target, prop) {
      return prop in overrides ? (overrides as any)[prop] : Reflect.get(target, prop);
    },
    has(target, prop) {
      return prop in overrides || prop in target;
    },
  });
});

const {EpisodeScreen} = require('../src/details/EpisodeScreen');
const {EpisodePopup} = require('../src/details/EpisodePopup');

const cwRow = (over: Partial<Record<string, unknown>> = {}) => ({
  pluginId: PLUGIN,
  mediaId: EPISODE,
  parentId: SERIES,
  navigationContext: '',
  title: 'Ep-02',
  poster: '',
  progressTime: 300,
  totalTime: 1400,
  lastUpdated: '',
  rating: 0,
  genres: [],
  plot: '',
  year: 0,
  seasonNumber: 1,
  episodeNumber: 2,
  badge: '',
  episodeNumbering: 0,
  ...over,
});

const item = {
  id: EPISODE,
  title: 'Ep-02',
  showId: SERIES,
  parentId: SERIES,
  mediaType: 'episode',
  posterUrl: '',
  plot: '',
  year: 0,
  rating: 0,
  vote: 0,
  duration: 24,
  extra: {},
};

const ctx = {
  pluginId: PLUGIN,
  seriesId: SERIES,
  seriesTitle: 'Serie',
  seriesPoster: '',
  seriesCover: '',
  seriesRating: 0,
  seriesYear: 0,
  seriesGenres: [],
};

const episode = {
  id: EPISODE,
  title: 'Ep-02',
  episodeNumber: 2,
  seasonNumber: 1,
  thumbnailUrl: '',
  airDate: '',
  duration: 24,
  vote: 0,
  plot: '',
  showId: SERIES,
  parentId: SERIES,
  extra: {},
  episodeNumbering: 0,
};

function setup() {
  mockGetDetails.mockImplementation(async () => ({item, episode: null}));
  mockGetStreams.mockResolvedValue([{id: STREAM, label: 'ITA'}]);
}

function hasResume(tree: TestRenderer.ReactTestRenderer): boolean {
  return tree.root.findAll(n => n.props && n.props.accessibilityLabel === 'Riprendi').length > 0;
}

async function mountScreen(cw: unknown[]) {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      <EpisodeScreen
        pluginId={PLUGIN}
        mediaId={EPISODE}
        showTitle="Serie"
        L={computeLayout(1920, 1080)}
        cw={cw}
        refocus={0}
        canDownload={false}
        onBack={() => {}}
        onPlay={() => {}}
      />,
    );
  });
  return tree;
}

beforeEach(setup);

test('EpisodeScreen offers Riprendi when the CW row carries the episode media id', async () => {
  const tree = await mountScreen([cwRow()]);
  expect(hasResume(tree)).toBe(true);
  await act(async () => tree.unmount());
});

test('EpisodeScreen ignores a CW row of another series whose stream id matches', async () => {
  const tree = await mountScreen([cwRow({mediaId: STREAM, parentId: 'other-series'})]);
  expect(hasResume(tree)).toBe(false);
  await act(async () => tree.unmount());
});

test('EpisodeScreen still resumes from a CW row keyed on one of this episode\'s streams', async () => {
  const tree = await mountScreen([cwRow({mediaId: STREAM, parentId: SERIES})]);
  expect(hasResume(tree)).toBe(true);
  await act(async () => tree.unmount());
});

async function popupStartAt(cw: unknown[]) {
  const onPlay = jest.fn();
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      <EpisodePopup
        ctx={ctx}
        episode={episode}
        W={1920}
        H={1080}
        cw={cw}
        onPlay={onPlay}
        onClose={() => {}}
      />,
    );
  });
  // Press the source button (the last pressable that is not the close chip).
  const pressable = tree.root.findAll(
    n => typeof n.props.onPress === 'function' && n.props.accessibilityLabel !== 'Chiudi',
  );
  const target = pressable[pressable.length - 1];
  await act(async () => {
    target.props.onPress();
  });
  expect(onPlay).toHaveBeenCalled();
  const startAt = onPlay.mock.calls[0][2];
  await act(async () => tree.unmount());
  return startAt;
}

test('EpisodePopup resumes a CW row keyed on one of this episode\'s streams', async () => {
  expect(await popupStartAt([cwRow({mediaId: STREAM, parentId: SERIES})])).toBe(300);
});

test('EpisodePopup does not resume a CW row of another series', async () => {
  expect(await popupStartAt([cwRow({mediaId: STREAM, parentId: 'other-series'})])).toBe(0);
});