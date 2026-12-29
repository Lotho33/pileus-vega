import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {MetaWithKind} from '../src/components/MetaWithKind';
import {EPISODE_KIND_COLOR} from '../src/core/episodeKind';

// Vega counts a nested style's place in bytes: after a "·" the colour starts
// one letter late. So the word must be a Text of its own, not inside another.
test('«Filler» è un testo a sé, tutto nel suo colore', () => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<MetaWithKind parts={['Ep. 2', '24 min']} kind="Filler" at={2} style={{fontSize: 18}} />);
  });
  const texts = r.root.findAll(n => (n.type as unknown) === 'Text');
  expect(texts.map(n => n.props.children)).toEqual(['Ep. 2  ·  24 min', '·', 'Filler']);
  expect(Object.assign({}, ...[texts[2].props.style].flat(5)).color).toBe(EPISODE_KIND_COLOR);
  act(() => r.update(<MetaWithKind parts={['', '24 min', 'Trama']} style={{fontSize: 18}} />));
  expect(r.root.findAll(n => (n.type as unknown) === 'Text').map(n => n.props.children)).toEqual(['24 min  ·  Trama']);
});
