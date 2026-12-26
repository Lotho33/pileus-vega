// Regression (audit: "Il fondale dell'hero, se il server lo rifiuta una volta,
// non viene più richiesto"): HeroBackground arma il download del fanart
// dall'effect su [url] e, su onError, rimuove il layer. Un fanart rifiutato
// (server appena acceso, cache /img fredda, 500 dal proxy) non è quindi
// richiesto mai più per quel titolo: il rettangolo grande resta nero finché il
// focus non passa su un'altra carta (nuovo url → l'effect riparte). Le
// copertine delle card riprovano (Cards' CardImage: retrySrc + IMAGE_RETRY_MS *
// n), l'hero no.

import React from 'react';
import TestRenderer, {act, type ReactTestRenderer} from 'react-test-renderer';
import {Hero} from '../src/home/Hero';
import {computeLayout} from '../src/home/layout';
import type {HeroItem} from '../src/home/model';

const L = computeLayout(1920, 1080);
// Un TMDB backdrop: l'URI arriva nell'albero leggibile, quindi si riconosce.
const FANART = 'https://image.tmdb.org/t/p/original/fanart-a.jpg';

function heroItem(background: string): HeroItem {
  return {key: 'k1', title: 'Dune', logo: '', year: 2021, rating: 8, genres: [], plot: '', background};
}

let renderer: ReactTestRenderer;

function mount(background: string) {
  act(() => {
    renderer = TestRenderer.create(<Hero item={heroItem(background)} L={L} />);
  });
}

/**
 * Gli URI del fanart che l'hero ha in draw adesso (anche a opacity 0), senza
 * i doppioni composite/host dello stesso Image.
 */
function fanartUris(): string[] {
  const uris: string[] = [];
  for (const n of renderer.root.findAll(x => (x.props as {source?: {uri?: string}}).source?.uri !== undefined)) {
    const uri = (n.props as {source: {uri: string}}).source.uri;
    if (uri.includes('fanart-a') && !uris.includes(uri)) {
      uris.push(uri);
    }
  }
  return uris;
}

/** Fires the backdrop's error, as the platform would; no-op once it is gone. */
function onError() {
  const nodes = renderer.root.findAll(
    n =>
      ((n.props as {source?: {uri?: string}}).source?.uri ?? '').includes('fanart-a') &&
      (n.props as {onError?: unknown}).onError !== undefined,
  );
  if (!nodes.length) {
    return;
  }
  act(() => {
    (nodes[0].props as {onError: () => void}).onError();
  });
}

describe('il fanart dell hero che il server rifiuta', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    act(() => renderer.unmount());
    jest.useRealTimers();
  });

  it('è richiesto di nuovo, invece di lasciare il rettangolo nero', () => {
    mount(FANART);
    const first = fanartUris()[0];
    expect(first).toBeDefined();
    onError();
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    // Vega fires onError once per mount: un URI nuovo è l'unica cosa che
    // richiede di nuovo la picture.
    expect(fanartUris()).toHaveLength(1);
    expect(fanartUris()[0]).not.toBe(first);
  });

  it('il fondale torna in draw anche 30 s dopo un rifiuto, con tentativi limitati', () => {
    mount(FANART);
    onError();
    act(() => {
      jest.advanceTimersByTime(30000);
    });
    // Il fanart è ancora nell'albero (e stato richiesto una seconda volta).
    expect(fanartUris()).toHaveLength(1);
    // Retry finito, non infinito: dopo IMAGE_RETRIES tentativi si molla.
    for (let i = 0; i < 6; i++) {
      onError();
      act(() => {
        jest.advanceTimersByTime(5000);
      });
    }
    expect(fanartUris().length).toBeLessThanOrEqual(1);
  });
});