import {
  holdStepMs,
  stepCurve,
  brakeMs,
  brakePlan,
  holdCurve,
  holdProgress,
  holdSpeed,
  stopCard,
} from '../src/home/rowGlideMath';

// Distance covered per 16 ms frame along a curve.
const steps = (c: ReturnType<typeof holdCurve>) => {
  const out: number[] = [];
  let prev = 0;
  for (let t = 16; t < c.ms + 16; t += 16) {
    const x = holdProgress(Math.min(1, t / c.ms), c) * c.dist;
    out.push(x - prev);
    prev = x;
  }
  return out;
};

describe('holdCurve', () => {
  it('runs linear at speed v with no head or tail', () => {
    const c = holdCurve(600, 0.6, 0);
    expect(c.ms).toBeCloseTo(1000);
    expect(holdProgress(0.5, c)).toBeCloseTo(0.5);
  });

  it('from rest speeds up smoothly, then holds speed, then eases into the end', () => {
    const c = holdCurve(1000, 0.6, 75, 60, 0);
    const d = steps(c);
    // Never a backstep, never faster than v.
    expect(Math.min(...d)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...d)).toBeLessThanOrEqual(0.6 * 16 + 0.01);
    // Starts slow and gains speed frame by frame.
    expect(d[0]).toBeLessThan(d[2]);
    expect(d[2]).toBeLessThan(d[4]);
    expect(holdProgress(1, c)).toBe(1);
  });

  it('is continuous where the phases meet', () => {
    const c = holdCurve(1000, 0.6, 75, 60, 0.2);
    for (const t of [c.tHead, c.tHead + c.tLin]) {
      const a = holdProgress((t - 0.01) / c.ms, c);
      const b = holdProgress((t + 0.01) / c.ms, c);
      expect(Math.abs(a - b) * c.dist).toBeLessThan(0.05);
    }
    expect(holdSpeed(c, 0)).toBeCloseTo(0.2);
    expect(holdSpeed(c, c.tHead + 1)).toBeCloseTo(0.6);
  });

  it('shares a short distance between head and tail', () => {
    const c = holdCurve(50, 0.6, 75, 60, 0);
    expect(c.head + c.tail).toBeCloseTo(50);
    expect(c.tLin).toBeCloseTo(0);
  });
});

describe('stopCard / brakeMs', () => {
  const p = {stride: 100, fit: 6, margin: 1, slots: 30, focus: 6, minAhead: 0.33};
  it('stops at the next boundary at least minAhead on', () => {
    expect(stopCard(-250, 1, p)).toBe(3);
    expect(stopCard(-280, 1, p)).toBe(4);
  });
  it('bounds the brake', () => {
    expect(brakeMs(100, 0.6, 120, 520)).toBeCloseTo(333.3, 0);
    expect(brakeMs(1000, 0.6, 120, 520)).toBe(520);
  });
});

describe('brakePlan', () => {
  // Speed in px/ms over the first 16 ms frame.
  const startSpeed = (p: ReturnType<typeof brakePlan>, dist: number) => (p.progress(16 / p.ms) * dist) / 16;
  it('a near stop: the plain ease-out', () => {
    const p = brakePlan(100, 0.6, 120, 520);
    expect(p.ms).toBeCloseTo(333.3, 0);
    expect(p.progress(1)).toBeCloseTo(1, 5);
  });
  it('a far stop never starts faster than the row moved', () => {
    const dist = 260;
    const p = brakePlan(dist, 0.6, 120, 520);
    expect(startSpeed(p, dist)).toBeLessThanOrEqual(0.6 + 1e-6);
    expect(p.progress(1)).toBeCloseTo(1, 5);
    expect(p.ms).toBeLessThanOrEqual((1.25 * dist) / 0.6 + 1e-6);
  });
  it('ends at rest', () => {
    const dist = 260;
    const p = brakePlan(dist, 0.6, 120, 520);
    const last = (p.progress(1) - p.progress(1 - 16 / p.ms)) * dist;
    expect(last).toBeLessThan(1);
  });
});

describe('held steps', () => {
  test('about one speed for posters, a Top 10 and live cards', () => {
    const v = [276, 497, 610].map(stride => stride / holdStepMs(stride, 1920));
    expect(Math.max(...v) / Math.min(...v)).toBeLessThan(1.1);
    // Small covers never flicker by, wide cards never crawl.
    expect(holdStepMs(120, 1920)).toBe(150);
    expect(holdStepMs(1500, 1920)).toBe(320);
    expect(holdStepMs(276 / 2, 960)).toBe(150);
  });

  test('one speed through the steps, a brake when none follows', () => {
    const stride = 250;
    const every = 200;
    let left = 0;
    const speeds: number[] = [];
    for (let i = 0; i < 20; i++) {
      left += stride;
      const c = stepCurve(left, stride, every, i > 0);
      for (let t = 0; t < every; t += 16) {
        if (i > 4) {
          speeds.push(holdSpeed(c, t));
        }
      }
      left -= left * holdProgress(every / c.ms, c);
    }
    expect(Math.max(...speeds) / Math.min(...speeds)).toBeLessThan(1.1);
    const last = stepCurve(left + stride, stride, every, true);
    expect(holdSpeed(last, last.ms - 16)).toBeLessThan(holdSpeed(last, 0) * 0.35);
    expect(holdProgress(1, last)).toBe(1);
  });

  test('left behind, it catches up without a leap', () => {
    const c = stepCurve(900, 250, 200, true);
    expect(holdSpeed(c, 100)).toBeLessThanOrEqual((250 / 200) * 1.15 + 1e-9);
  });
});
