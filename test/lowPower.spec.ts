import {applyLowPower, lowPowerUi} from '../src/core/lowPower';

describe('hardware modesto', () => {
  it('follows the device setting; automatic is off on Vega', () => {
    applyLowPower('auto');
    expect(lowPowerUi()).toBe(false);
    applyLowPower('on');
    expect(lowPowerUi()).toBe(true);
    applyLowPower('off');
    expect(lowPowerUi()).toBe(false);
  });
});
