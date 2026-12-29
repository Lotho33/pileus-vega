// Closing what a row opened (a page, a dialog) gives the focus back to that
// row, as in the Flutter app; it always went to the first one.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {View} from 'react-native';

let mockTarget: (() => unknown) | null = null;
jest.mock('../src/core/focus', () => ({
  focusSoon: (get: () => unknown) => {
    mockTarget = get;
    return () => {};
  },
}));

import {Page, PageMemory, PageMemoryContext, Row} from '../src/settings/ui';

function Rows({token = 0, labels}: {token?: number; labels: string[]}) {
  const first = React.useRef<View>(null);
  return (
    <Page title="Pagina" first={first} focusToken={token}>
      {labels.map((l, i) => (
        <Row key={l} ref={i === 0 ? first : undefined} label={l} onPress={() => {}} />
      ))}
    </Page>
  );
}

const target = () => (mockTarget?.() as {props?: {accessibilityLabel?: string}} | null)?.props?.accessibilityLabel;
const press = (r: TestRenderer.ReactTestRenderer, label: string) =>
  act(() => r.root.findAll(n => n.props.accessibilityLabel === label && n.props.onPress)[0].props.onPress());

function mount(el: React.ReactElement) {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(el, {createNodeMock: e => ({props: e.props})});
  });
  return r;
}

test('chiusa una finestra il focus torna alla riga che l’ha aperta', () => {
  const r = mount(<Rows labels={['Profilo', 'Server', 'Plugin']} />);
  expect(target()).toBe('Profilo');
  press(r, 'Plugin');
  act(() => r.update(<Rows token={1} labels={['Profilo', 'Server', 'Plugin']} />));
  expect(target()).toBe('Plugin');
  // The row is gone meanwhile («Imposta PIN» → «Cambia PIN»): the first one.
  act(() => r.update(<Rows token={2} labels={['Profilo', 'Server']} />));
  expect(target()).toBe('Profilo');
  act(() => r.unmount());
});

test('tornando da una sottopagina, rimontata, la riga è ricordata', () => {
  const memory: PageMemory = {};
  const page = (
    <PageMemoryContext.Provider value={memory}>
      <Rows labels={['Profilo', 'Server', 'Plugin']} />
    </PageMemoryContext.Provider>
  );
  const a = mount(page);
  press(a, 'Server');
  act(() => a.unmount());
  const b = mount(page);
  expect(target()).toBe('Server');
  act(() => b.unmount());
});
