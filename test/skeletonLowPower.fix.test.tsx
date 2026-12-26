// Regression (audit #3): "Hardware modesto"activato con gli skeleton già a
// schermo non fermava il loop di usePulse(), che leggeva lowPowerUi() una sola
// volta dentro un useEffect a dipendenze [] e non si iscriveva con useLowPower()
// (che core/lowPower espone apposta). Caso specchio: disattivando l'opzione,
// gli skeleton già montati restavano statici finché la riga non rimontava.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {Animated} from 'react-native';
import {applyLowPower} from '../src/core/lowPower';
import {RowSkeleton} from '../src/components/Skeleton';
import {computeLayout} from '../src/home/layout';

jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}}), removeEventListener: () => {}}),
    useWindowDimensions: () => ({width: 1920, height: 1080, scale: 2, fontScale: 1}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

const counters = {starts: 0, stops: 0};
let loopSpy: jest.SpyInstance | null = null;

beforeEach(() => {
  counters.starts = 0;
  counters.stops = 0;
  loopSpy = jest.spyOn(Animated, 'loop').mockImplementation(
    () =>
      ({
        start: () => {
          counters.starts++;
        },
        stop: () => {
          counters.stops++;
        },
      }) as unknown as Animated.CompositeAnimation,
  );
  // 'off' = Hardware modesto disattivato: gli skeleton pulsano.
  act(() => {
    applyLowPower('off');
  });
});

afterEach(() => {
  loopSpy?.mockRestore();
  loopSpy = null;
});

function mountRow() {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<RowSkeleton L={computeLayout(1920, 1080)} />);
  });
  return r;
}

test('un loop già avviato si ferma quando si attiva «Hardware modesto»', () => {
  const r = mountRow();
  expect(counters.starts).toBe(1);
  expect(counters.stops).toBe(0);

  act(() => {
    applyLowPower('on');
  });
  // È esattamente l'effetto che l'utente ha chiesto: togliere frame dalla TV.
  expect(counters.stops).toBe(1);

  act(() => {
    r.unmount();
  });
  expect(counters.stops).toBe(1);
});

test('gli skeleton a schermo si animano quando «Hardware modesto» si disattiva', () => {
  act(() => {
    applyLowPower('on');
  });
  const r = mountRow();
  expect(counters.starts).toBe(0);

  act(() => {
    applyLowPower('off');
  });
  expect(counters.starts).toBe(1);

  act(() => {
    r.unmount();
  });
  expect(counters.stops).toBe(1);
});