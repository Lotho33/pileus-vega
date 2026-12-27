// Regression: after a symbols ⇄ letters layer switch the keyboard aims focus
// at a column written by hand (OnScreenKeyboard: col 1 for letters, 0 for
// symbols), which assumes ⇧ always occupies column 0 of the control row. The
// 'search' layout drops ⇧ on purpose, so its control row is ['123', '⌫']:
// coming back from symbols lands on ⌫ and the next OK deletes a character.
// The column must be derived from the row's real labels.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {OnScreenKeyboard, keyboardRows} from '../src/components/OnScreenKeyboard';

// FocusTint/useFocusScale start an Animated.timing per key; its timer would
// fire after the environment is torn down.
jest.mock('../src/core/motion', () => ({
  ...jest.requireActual('../src/core/motion'),
  motionOn: () => false,
}));

interface Mounted {
  press(label: string): void;
  /** Labels of the keys currently carrying hasTVPreferredFocus. */
  preferred(): string[];
}

// Both call sites use layout="search" with showEnter={false}
// (SearchScreen.tsx and home/QuickSearch.tsx).
function mount(layout: 'search' | 'text', showEnter = false): Mounted {
  let tree!: TestRenderer.ReactTestRenderer;
  act(() => {
    tree = TestRenderer.create(
      <OnScreenKeyboard value="" onChange={() => {}} layout={layout} showEnter={showEnter} width={900} takeFocus />,
    );
  });
  // One node per key: the Pressable the keyboard gives the label and onPress.
  const keys = () =>
    tree.root.findAll(
      n => typeof n.props.accessibilityLabel === 'string' && typeof n.props.onPress === 'function',
    );
  const press = (label: string) => {
    const key = keys().find(k => k.props.accessibilityLabel === label);
    if (!key) {
      throw new Error(`no key labelled ${label}`);
    }
    act(() => {
      key.props.onPress();
    });
  };
  return {
    press,
    preferred: () => keys().filter(k => k.props.hasTVPreferredFocus === true).map(k => k.props.accessibilityLabel),
  };
}

describe('on-screen keyboard layer-switch landing', () => {
  it('the search layout has no ⇧ key in any layer', () => {
    for (const symbols of [false, true]) {
      const labels = keyboardRows('search', {shift: false, symbols, showEnter: false}).flat().map(k => k.label);
      expect(labels).not.toContain('⇧');
    }
    expect(keyboardRows('search', {shift: false, symbols: false, showEnter: false})[4]).toEqual([
      {label: '123', flex: 2},
      {label: '⌫', flex: 2},
    ]);
  });

  it('search: back from symbols lands on «123», not on ⌫', () => {
    const kb = mount('search');
    expect(kb.preferred()).toEqual(['A']);
    kb.press('123');
    expect(kb.preferred()).toEqual(['ABC']);
    kb.press('ABC');
    expect(kb.preferred()).toEqual(['123']);
  });

  it('search with Invio (the other control row) lands on «123» too', () => {
    const kb = mount('search', true);
    kb.press('123');
    expect(kb.preferred()).toEqual(['ABC']);
    kb.press('ABC');
    expect(kb.preferred()).toEqual(['123']);
  });

  it('control: the text layout already landed on «123» and still does', () => {
    const kb = mount('text');
    kb.press('123');
    expect(kb.preferred()).toEqual(['ABC']);
    kb.press('ABC');
    expect(kb.preferred()).toEqual(['123']);
  });
});