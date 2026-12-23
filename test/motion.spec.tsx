import React from 'react';
import {Animated, Text} from 'react-native';
import TestRenderer, {act} from 'react-test-renderer';
import {FadeIn, Presence, useCurtain, useFocusScale, useInOut} from '../src/components/Motion';
import {applyLowPower} from '../src/core/lowPower';

// "Hardware modesto" turns every animation off: nothing may start a timing,
// values jump straight to where they'd end.
function Probe({flag}: {flag: boolean}) {
  const t = useInOut(flag, 'navSlide', 220, 120);
  const z = useFocusScale(flag, 1.04, 'navItems');
  const c = useCurtain('settingsFade', '#000');
  return (
    <>
      <Animated.View style={{opacity: t, transform: [{scale: z}]}} />
      {c.curtain}
      <FadeIn feature="dialogs">
        <Text>x</Text>
      </FadeIn>
      <Presence>{flag ? <Text>popup</Text> : null}</Presence>
    </>
  );
}

describe('motion switches', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    applyLowPower('auto');
  });

  it('starts no animation in hardware modesto', () => {
    applyLowPower('on');
    const timing = jest.spyOn(Animated, 'timing');
    let r: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<Probe flag={false} />);
    });
    act(() => r.update(<Probe flag={true} />));
    act(() => r.update(<Probe flag={false} />));
    expect(timing).not.toHaveBeenCalled();
  });

  it('keeps focus zoom off in hardware modesto', () => {
    applyLowPower('on');
    let z: Animated.Value | null = null;
    function Zoom() {
      z = useFocusScale(true, 1.04, 'navItems');
      return null;
    }
    act(() => {
      TestRenderer.create(<Zoom />);
    });
    expect((z as unknown as {__getValue: () => number}).__getValue()).toBe(1);
  });

  it('animates when it is off', () => {
    applyLowPower('off');
    const timing = jest.spyOn(Animated, 'timing');
    let r: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<Probe flag={false} />);
    });
    act(() => r.update(<Probe flag={true} />));
    expect(timing).toHaveBeenCalled();
  });
});

describe('hardware modesto keeps the row glide', () => {
  afterEach(() => applyLowPower('auto'));

  it('turns the rest off but not carouselGlide', () => {
    const {motionOn} = require('../src/core/motion');
    applyLowPower('on');
    expect(motionOn('carouselGlide')).toBe(true);
    expect(motionOn('screens')).toBe(false);
    applyLowPower('off');
    expect(motionOn('screens')).toBe(true);
  });
});
