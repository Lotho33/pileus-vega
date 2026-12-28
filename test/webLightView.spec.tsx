// The Samsung build's View (web/shims/light.tsx): what the app switches on a
// View on screen mustn't turn it into another component, or everything in it
// is built anew (the quick search was, at every opening).
jest.mock(
  'react-native-web',
  () => {
    const sheet = Object.assign((s: unknown) => ['c', {s}], {create: (o: object) => o});
    return {__esModule: true, StyleSheet: sheet, Text: 'rnw-text'};
  },
  {virtual: true},
);
jest.mock(
  'react-native-web/dist/exports/Text/TextAncestorContext',
  () => {
    const R = require('react');
    return {__esModule: true, default: R.createContext(false)};
  },
  {virtual: true},
);

import {isLightText, isLightView, lightView} from '../web/shims/light';

test('switching pointerEvents or dataSet keeps the same kind of View', () => {
  for (const pointerEvents of [undefined, 'auto', 'none', 'box-none', 'box-only']) {
    for (const dataSet of [undefined, {}, {asleep: ''}]) {
      expect(isLightView({style: {}, collapsable: false, pointerEvents, dataSet})).toBe(true);
    }
  }
});

test('what needs more than a div goes to the library', () => {
  expect(isLightView({onLayout: () => {}})).toBe(false);
  expect(isLightView({accessibilityLabel: 'x'})).toBe(false);
  expect(isLightView({onLayout: undefined})).toBe(true);
  expect(isLightText({children: ['a', 1, null]})).toBe(true);
  expect(isLightText({children: ['a', {type: 'b'}]})).toBe(false);
});

test('dataSet as the attributes spatial.ts reads', () => {
  const el: any = lightView({dataSet: {trapUp: '1', asleep: ''}}, null, {}, null);
  expect(el.props['data-trap-up']).toBe('1');
  expect(el.props['data-asleep']).toBe('');
});
