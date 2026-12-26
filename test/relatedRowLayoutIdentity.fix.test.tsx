// Regression (audit M1): useHomeLayout() non era memoizzato, quindi `L` era un
// oggetto nuovo a ogni render della pagina. Il memo() di RelatedRow (e i
// useMemo a valle) non scattavano mai: la pagina si ri-renderizza a ogni passo
// della finestra episodi o a ogni apertura/chiusura di un popup sopra di essa.

import React, {useCallback, useState} from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {RelatedRow} from '../src/details/RelatedRow';
import {useHomeLayout} from '../src/home/layout';
import type {RelatedEntry} from '../src/details/format';

// The kepler Dimensions stub has no subscription to remove; keep the real
// hook's shape but hand it fixed measures.
jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  const overrides = {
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

// One CarouselRow render = the row rebuilt its geometry and its cell array.
const mockRows = {n: 0};
jest.mock('../src/home/CarouselRow', () => {
  const actual = jest.requireActual('../src/home/CarouselRow');
  const CarouselRow = () => {
    mockRows.n += 1;
    return null;
  };
  return {...actual, CarouselRow};
});

const LISTS: {related: RelatedEntry[]; similar: RelatedEntry[]} = {
  related: [{id: 'r1', title: 'Rel 1', poster: '', rel: 'SEQUEL', lang: '', subs: ''}],
  similar: [],
};

/** The details page: it re-renders for its own state, the row's props do not. */
function Page({onOpen}: {onOpen: (c: unknown) => void}) {
  const L = useHomeLayout();
  return <RelatedRow pluginId="p" lists={LISTS} L={L} height={400} hPad={40} onOpen={onOpen} covered={false} />;
}

/** A control whose press only re-renders its parent. */
function Bump({onPress}: {onPress: () => void}) {
  return null;
}

describe('L stabile tiene in piedi il memo di RelatedRow', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;

  beforeEach(() => {
    mockRows.n = 0;
  });

  afterEach(() => {
    act(() => r?.unmount());
    r = null;
  });

  it('useHomeLayout() restituisce lo stesso oggetto con le stesse misure', () => {
    const seen: unknown[] = [];
    function Probe() {
      seen.push(useHomeLayout());
      return null;
    }
    act(() => {
      r = TestRenderer.create(<Probe />);
    });
    act(() => {
      r!.update(<Probe />);
    });
    expect(seen.length).toBe(2);
    expect(seen[1]).toBe(seen[0]);
  });

  it('la riga non si ricalcola quando la pagina ri-renderizza', () => {
    function Host() {
      const [, setTick] = useState(0);
      const onOpen = useCallback(() => {}, []);
      return (
        <>
          <Page onOpen={onOpen} />
          <Bump onPress={() => setTick(t => t + 1)} />
        </>
      );
    }
    act(() => {
      r = TestRenderer.create(<Host />);
    });
    const first = mockRows.n;
    expect(first).toBe(1);
    // Three re-renders of the page (as a held ↓ steps the episode window).
    for (let i = 0; i < 3; i++) {
      act(() => {
        r!.root.findByType(Bump).props.onPress();
      });
    }
    expect(mockRows.n).toBe(first);
  });
});