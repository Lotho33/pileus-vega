import {applyLowPower} from '../src/core/lowPower';
import {applyAnimations, motionOn} from '../src/core/motion';
import {sanitize} from '../src/core/devicePrefs';

describe('Animazioni (BETA)', () => {
  afterEach(() => {
    applyAnimations(true);
    applyLowPower('auto');
  });

  it('is off by default on the device', () => {
    expect(sanitize(undefined).animations).toBe(false);
    expect(sanitize({animations: true}).animations).toBe(true);
    expect(sanitize({animations: 'yes'}).animations).toBe(false);
  });

  it('off: only the row glide stays', () => {
    applyLowPower('off');
    applyAnimations(false);
    expect(motionOn('carouselGlide')).toBe(true);
    expect(motionOn('focusZoom')).toBe(false);
    expect(motionOn('screens')).toBe(false);
  });

  it('on: follows the per-feature switches and Hardware modesto', () => {
    applyLowPower('off');
    applyAnimations(true);
    expect(motionOn('focusZoom')).toBe(true);
    applyLowPower('on');
    expect(motionOn('focusZoom')).toBe(false);
  });
});
