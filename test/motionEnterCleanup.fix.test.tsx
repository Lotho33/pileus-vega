// Entrance animations must be stopped when their view goes away: every popup,
// dialog and page in the app starts one, and a TimingAnimation left attached to
// its native node keeps counting for the whole session.
import React from 'react';
import {Animated, View} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {FadeIn, PopIn, useCurtain} from '../src/components/Motion';
import {applyAnimations} from '../src/core/motion';
import {applyLowPower} from '../src/core/lowPower';

type FakeTiming = {start: jest.Mock; stop: jest.Mock};

function fakeTimings() {
  const started: FakeTiming[] = [];
  const spy = jest.spyOn(Animated, 'timing').mockImplementation(() => {
    const a: FakeTiming = {
      start: jest.fn((cb?: (s: {finished: boolean}) => void) => cb?.({finished: true})),
      stop: jest.fn(),
    };
    started.push(a);
    return a as unknown as ReturnType<typeof Animated.timing>;
  });
  return {started, spy};
}

const stops = (list: FakeTiming[]) => list.filter(a => a.stop.mock.calls.length > 0).length;

beforeEach(() => {
  applyAnimations(true);
  applyLowPower('off');
});

afterEach(() => {
  applyAnimations(false);
  applyLowPower('auto');
  jest.restoreAllMocks();
});

describe('Motion: le animazioni d ingresso si fermano allo smontaggio', () => {
  it('FadeIn: una animazione al mount, una stop allo smontaggio', () => {
    const {started, spy} = fakeTimings();
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <FadeIn feature="dialogs">
          <View />
        </FadeIn>,
      );
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(started[0].start).toHaveBeenCalledTimes(1);
    act(() => {
      tree.unmount();
    });
    expect(started[0].stop).toHaveBeenCalledTimes(1);
    expect(stops(started)).toBe(1);
  });

  it('PopIn: due FadeIn, due animazioni, due stop', () => {
    const {started} = fakeTimings();
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <PopIn>
          <View />
        </PopIn>,
      );
    });
    expect(started).toHaveLength(2);
    act(() => {
      tree.unmount();
    });
    expect(started.every(a => a.stop.mock.calls.length === 1)).toBe(true);
  });

  it('25 popup aperti e chiusi: nessuna animazione sopravvive', () => {
    const {started} = fakeTimings();
    for (let i = 0; i < 25; i++) {
      let tree!: renderer.ReactTestRenderer;
      act(() => {
        tree = renderer.create(
          <PopIn>
            <View />
          </PopIn>,
        );
      });
      act(() => {
        tree.unmount();
      });
    }
    expect(started).toHaveLength(50);
    expect(stops(started)).toBe(50);
  });

  it('useCurtain: l ingresso della pagina si ferma allo smontaggio', () => {
    const {started} = fakeTimings();
    function Page() {
      useCurtain('screens', '#000000');
      return <View />;
    }
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<Page />);
    });
    expect(started).toHaveLength(1);
    act(() => {
      tree.unmount();
    });
    expect(started[0].stop).toHaveBeenCalledTimes(1);
  });
});
