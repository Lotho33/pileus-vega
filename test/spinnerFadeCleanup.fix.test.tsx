// Regressione (audit M2): Spinner cleanup ferma solo il loop
// (src/components/Spinner.tsx `return () => loop.stop()`), non l'Animated.timing
// del fade d'ingresso. Un fetch che risolve in 200 ms smonta il spinner prima
// che i 220 ms del fade finiscano: l'animazione resta viva (una per schermata).

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {Animated} from 'react-native';
import {Spinner} from '../src/components/Spinner';

const timings: Array<{duration: number; start: jest.Mock; stop: jest.Mock}> = [];
const loops: Array<{start: jest.Mock; stop: jest.Mock}> = [];

beforeAll(() => {
  jest.spyOn(Animated, 'timing').mockImplementation(((_v: unknown, cfg: {duration: number}) => {
    const a = {start: jest.fn(), stop: jest.fn()};
    timings.push({duration: cfg.duration, ...a});
    return a;
  }) as unknown as typeof Animated.timing);
  jest.spyOn(Animated, 'loop').mockImplementation((anim: {start: () => void}) => {
    const l = {start: jest.fn(() => anim.start()), stop: jest.fn()};
    loops.push(l);
    return l as unknown as ReturnType<typeof Animated.loop>;
  });
});

afterAll(() => {
  jest.restoreAllMocks();
});

test("Spinner ferma il fade d'ingresso insieme al loop", () => {
  timings.length = 0;
  loops.length = 0;
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<Spinner size="large" />);
  });
  // Il fade (220 ms) e il giro del loop (1000 ms).
  expect(timings.map(t => t.duration).sort((a, b) => a - b)).toEqual([220, 1000]);
  expect(timings.every(t => t.start.mock.calls.length === 1)).toBe(true);
  expect(loops).toHaveLength(1);
  act(() => {
    r.unmount();
  });
  expect(loops[0].stop.mock.calls.length).toBe(1);
  // Il fade non viene fermato: un'animazione orfana per ogni schermata montata
  // e smontata prima dei 220 ms.
  expect(timings.filter(t => t.stop.mock.calls.length > 0)).toHaveLength(1);
});
