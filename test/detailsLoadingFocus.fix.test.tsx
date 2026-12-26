// Regression (audit): i popup dei dettagli non programmano nessuna focusSoon
// dentro di sé mentre l'RPC è in volo. EpisodePopup/LivePopup gate their
// «Chiudi» fallback on `!sources.loading` and SourceButtons renders only a
// spinner, so during GetStreams nothing is ever aimed inside the scrim; the
// native engine leaves focus where it was (cf. core/focus.ts) and the D-pad
// acts on the page behind. MediaInfoPopup is worse: while GetDetails travels
// it renders no focusable control at all (`loading ? null : <…Bar/>`). The
// close control has to be aimed unconditionally, as ConfirmDialog does, and
// the later focusSoon moves it onto the first button when the RPC answers.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

// focusSoon riceve un getter: il target è ciò che il ref vale quando il timer
// gira. Sostituzione completa (nessun timer): il test non dipende dai 0/60 ms.
const mockAims: Array<() => unknown> = [];
jest.mock('../src/core/focus', () => {
  const actual = jest.requireActual('../src/core/focus');
  return {
    __esModule: true,
    ...actual,
    focusSoon: (get: () => unknown) => (mockAims.push(get), () => {}),
  };
});

const mockApi: Record<string, unknown> = {};
jest.mock('../src/core/api', () => ({
  __esModule: true,
  // Lazy: la trappola gira sull'accesso alla proprietà, dopo che le mock vars esistono.
  mycelium: new Proxy({} as Record<string, unknown>, {get: (_t, k) => mockApi[String(k)]}),
}));

jest.mock('../src/state/auth', () => ({
  __esModule: true,
  useAuth: () => ({profile: {preferencesJson: ''}}),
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

// Il vero Spinner è un Animated.loop con timer veri: un View basta qui.
jest.mock('../src/components/Spinner', () => ({
  __esModule: true,
  Spinner: (p: any) =>
    require('react').createElement(require('react-native').View, {...p, accessibilityLabel: 'Caricamento'}),
}));

jest.mock('../src/core/warm', () => ({__esModule: true, useWarm: () => undefined}));
jest.mock('../src/downloads/downloadedIndex', () => ({__esModule: true, useDownloaded: () => false}));

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const R = require('react');
  const noop = () => {};
  const overrides = {
    TVFocusGuideView: (props: any) => R.createElement(actual.View, props),
    useTVEventHandler: noop,
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: noop})}),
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

const {EpisodePopup} = require('../src/details/EpisodePopup');
const {LivePopup} = require('../src/details/LivePopup');
const {MediaInfoPopup} = require('../src/details/MediaInfoPopup');
import {DetailsResponse, StreamSource} from '../src/gen/media';

const source = (id: string, label: string): StreamSource => ({id, label, quality: '', isLive: false, path: []});

const ctx = {
  pluginId: 'p',
  seriesId: 's1',
  seriesTitle: 'Serie',
  seriesPoster: '',
  seriesCover: '',
  seriesRating: 0,
  seriesYear: 0,
  seriesGenres: [],
};

const episode = {
  id: 'ep-2',
  title: 'Ep-02',
  episodeNumber: 2,
  seasonNumber: 1,
  thumbnailUrl: '',
  airDate: '',
  duration: 24,
  vote: 0,
  plot: '',
  showId: 's1',
  parentId: 's1',
  extra: {},
  episodeNumbering: 0,
};

const liveItem = {
  id: 'lv-1',
  title: 'Partita',
  mediaType: 'live',
  posterUrl: '',
  plot: '',
  year: 0,
  rating: 0,
  extra: {sport_cat: 'soccer'},
};

/** GetStreams e GetDetails non rispondono finché la settle non è chiamata. */
let settleStreams: () => void = () => {};
let settleDetails: () => void = () => {};

const pendingStreams = () =>
  new Promise<StreamSource[]>(res => {
    settleStreams = () => res([source('st-ita', 'ITA')]);
  });
const pendingDetails = () =>
  new Promise<DetailsResponse>(res => {
    settleDetails = () => res(DetailsResponse.fromPartial({}));
  });

/** Il controllo cui una focusSoon punta, per la sua caption. */
const aimedLabels = (): (string | null)[] =>
  mockAims.map(g => (g() as {props?: {accessibilityLabel?: string}} | null)?.props?.accessibilityLabel ?? null);

/** I controlli premibili renderizzati (ciò che il D-pad può azionare). */
const focusables = (tree: TestRenderer.ReactTestRenderer) =>
  tree.root.findAll(n => typeof n.props.onPress === 'function' && typeof n.props.accessibilityLabel === 'string')
    .length;

beforeEach(() => {
  jest.clearAllMocks();
  mockAims.length = 0;
  mockApi.getStreams = pendingStreams;
  mockApi.getDetails = pendingDetails;
});

describe('EpisodePopup', () => {
  it('mentre GetStreams viaggia il focus parte da «Chiudi»', () => {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
      tree = TestRenderer.create(
        <EpisodePopup ctx={ctx} episode={episode} W={1920} H={1080} cw={[]} onPlay={() => {}} onClose={() => {}} />,
      );
    });
    // Lo spinner è l'unico contenuto dei pulsanti, ma «Chiudi» c'è ed è puntabile.
    expect(focusables(tree)).toBeGreaterThan(0);
    expect(aimedLabels()).toContain('Chiudi');
    act(() => tree.unmount());
  });

  it('quando le sorgenti arrivano il focus passa alla prima', async () => {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
      tree = TestRenderer.create(
        <EpisodePopup ctx={ctx} episode={episode} W={1920} H={1080} cw={[]} onPlay={() => {}} onClose={() => {}} />,
      );
    });
    expect(aimedLabels()).toContain('Chiudi');
    await act(async () => settleStreams());
    expect(aimedLabels()[aimedLabels().length - 1]).toBe('ITA');
    act(() => tree.unmount());
  });

  it('con zero sorgenti il focus resta su «Chiudi»', async () => {
    mockApi.getStreams = () => new Promise<StreamSource[]>(res => (settleStreams = () => res([])));
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
      tree = TestRenderer.create(
        <EpisodePopup ctx={ctx} episode={episode} W={1920} H={1080} cw={[]} onPlay={() => {}} onClose={() => {}} />,
      );
    });
    await act(async () => settleStreams());
    expect(aimedLabels()[aimedLabels().length - 1]).toBe('Chiudi');
    act(() => tree.unmount());
  });
});

describe('LivePopup', () => {
  it('mentre GetStreams viaggia il focus parte da «Chiudi»', () => {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
      tree = TestRenderer.create(<LivePopup pluginId="p" item={liveItem} onPlay={() => {}} onClose={() => {}} />);
    });
    expect(focusables(tree)).toBeGreaterThan(0);
    expect(aimedLabels()).toContain('Chiudi');
    act(() => tree.unmount());
  });
});

describe('MediaInfoPopup', () => {
  it("mentre GetDetails viaggia c'è un controllo focusabile e viene puntato", () => {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
      tree = TestRenderer.create(
        <MediaInfoPopup
          pluginId="p"
          mediaId="mv1"
          title="Blade Runner"
          poster=""
          W={1920}
          H={1080}
          onClose={() => {}}
        />,
      );
    });
    expect(focusables(tree)).toBeGreaterThan(0);
    expect(aimedLabels()).toContain('Chiudi');
    act(() => tree.unmount());
  });

  it('quando i dettagli arrivano il focus è sulla barra', async () => {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
      tree = TestRenderer.create(
        <MediaInfoPopup
          pluginId="p"
          mediaId="mv1"
          title="Blade Runner"
          poster=""
          W={1920}
          H={1080}
          open={{label: 'Vai ai dettagli', icon: 'info', onPress: () => {}}}
          onClose={() => {}}
        />,
      );
    });
    expect(aimedLabels()).toContain('Chiudi');
    await act(async () => settleDetails());
    expect(aimedLabels()[aimedLabels().length - 1]).toBe('Vai ai dettagli');
    act(() => tree.unmount());
  });
});
