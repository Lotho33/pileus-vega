// L'utente, sulla Fire TV: nelle Info la riga «episodio · Filler» finiva sopra
// il titolo. Quella riga può cedere spazio (flexShrink) a ciò che ha accanto:
// messa direttamente nella colonna del pannello, cedeva in altezza.
import React from 'react';
import {StyleSheet, View} from 'react-native';
import TestRenderer, {act} from 'react-test-renderer';
import {MetaWithKind} from '../src/components/MetaWithKind';
import {InfoPanel} from '../src/player/InfoPanel';

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    useTVEventHandler: () => {},
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => over[k as string] ?? t[k]});
});

it('la riga episodio · Filler sta in un riquadro che tiene la sua altezza', () => {
  const info = {
    overline: 'ONE PIECE',
    badge: 'Ep. 102',
    kind: 'Filler',
    title: 'T',
    facts: [],
    genres: [],
    plot: '',
    rows: [],
  };
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<InfoPanel base={info as never} details={null} onClose={() => {}} />);
  });
  let box = r.root.findByType(MetaWithKind).parent!;
  while (box.type !== View) {
    box = box.parent!;
  }
  const style = StyleSheet.flatten(box.props.style);
  expect(style.flexShrink).toBe(0);
  expect(style.minHeight).toBeGreaterThan(0);
  act(() => r.unmount());
});
