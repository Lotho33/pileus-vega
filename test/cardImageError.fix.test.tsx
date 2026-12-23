import React from 'react';
import {Text as RNText} from 'react-native';
import TestRenderer, {act, type ReactTestRenderer} from 'react-test-renderer';
import {PosterCard} from '../src/home/Cards';
import {setImageProxyBase} from '../src/core/images';
import type {CardModel} from '../src/home/model';

const TITLE = 'Dune';
const JELLYFIN = 'http://jf.lan/Items/0123456789abcdef0123456789abcdef/Images/Primary';

function card(): CardModel {
  return {
    key: 'k1',
    open: {pluginId: 'p', mediaId: 'm', mediaType: 'movie', isDir: false, title: TITLE, view: 'details'},
    title: TITLE,
    image: JELLYFIN,
    overline: '',
    progress: 0,
    progressLabel: '',
    badge: '',
    hero: {key: 'k1', title: TITLE, logo: '', year: 0, rating: 0, genres: [], plot: '', background: ''},
  };
}

let renderer: ReactTestRenderer;
/** Every URI the card asked for, in order: the tree only holds the latest. */
const asked: string[] = [];

function mount() {
  act(() => {
    renderer = TestRenderer.create(
      <PosterCard card={card()} width={200} height={300} preferred onFocus={() => {}} onPress={() => {}} />,
    );
  });
  snapshot();
}

/** Records the URI the card's <Image> is showing right now. */
function snapshot(): string[] {
  for (const n of renderer.root.findAll(x => (x.props as {source?: {uri?: string}}).source !== undefined)) {
    const uri = (n.props as {source: {uri: string}}).source.uri;
    if (asked[asked.length - 1] !== uri) {
      asked.push(uri);
    }
  }
  return asked;
}

/** Fires the picture's error, as the platform would; no-op once it is gone. */
function onError() {
  const nodes = renderer.root.findAll(n => (n.props as {onError?: unknown}).onError !== undefined);
  if (!nodes.length) {
    return;
  }
  act(() => {
    (nodes[0].props as {onError: () => void}).onError();
  });
}

function placeholderTexts(): string[] {
  return renderer.root
    .findAllByType(RNText)
    .filter(n => n.props.children === TITLE && n.props.numberOfLines === 3)
    .map(() => TITLE);
}

describe('a card image error is not final', () => {
  beforeEach(() => {
    setImageProxyBase('http://10.0.0.204:8000/');
    asked.length = 0;
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
    act(() => renderer.unmount());
  });

  it('asks the proxy once for a card with a picture', () => {
    mount();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('/img?u=');
    expect(placeholderTexts()).toHaveLength(0);
  });

  it('re-requests the URI after an error instead of leaving the tile dark', () => {
    mount();
    onError();
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    snapshot();
    // Vega fires onError once and never retries: a new URI is the only thing
    // that asks for the picture again.
    expect(asked.length).toBeGreaterThan(1);
    expect(asked[asked.length - 1]).not.toBe(asked[0]);
  });

  it('shows the title placeholder when the picture fails for good', () => {
    mount();
    for (let i = 0; i < 6; i++) {
      onError();
      act(() => {
        jest.advanceTimersByTime(5000);
      });
      snapshot();
    }
    expect(placeholderTexts()).toEqual([TITLE]);
    // A bounded retry, not an endless one: at most IMAGE_RETRIES + 1 requests.
    expect(asked.length).toBeLessThanOrEqual(3);
  });
});
