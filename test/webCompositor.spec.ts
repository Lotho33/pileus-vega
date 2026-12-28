// The Samsung build's animations: keyframes for the compositor instead of a
// render per frame (web/compositor.ts).
import {Driver, keyframes, patchValue, sampleTimes, timingAt} from '../web/compositor';

/** Animated.Value and a timing, their parts the driver goes by. */
class Value {
  _animation: any = null;
  _children: any[] = [];
  constructor(public _value: number) {}
  __getValue() {
    return this._value;
  }
  __getChildren() {
    return this._children;
  }
  __addChild(c: any) {
    this._children.push(c);
  }
  __removeChild(c: any) {
    this._children.splice(this._children.indexOf(c), 1);
  }
  tick() {
    this._children.forEach(c => c.update());
  }
  setValue(v: number) {
    this._animation = null;
    this._value = v;
    this.tick();
  }
  animate(a: any) {
    a._fromValue = this._value;
    this._animation = a;
  }
  stopAnimation(cb?: (v: number) => void) {
    this._animation = null;
    cb?.(this._value);
  }
}
patchValue(Value);
const timing = (to: number, ms: number, wait = 0): any => ({
  _toValue: to,
  _duration: ms,
  _easing: (p: number) => p,
  _startTime: wait ? undefined : Date.now(),
});

let runs: any[];
let el: any;
beforeEach(() => {
  jest.useFakeTimers({now: 1000});
  runs = [];
  el = {
    style: {},
    animate(frames: any[], o: any) {
      const r: any = {frames, ...o, live: true, cancel: () => (r.live = false)};
      runs.push(r);
      return r;
    },
  };
});
afterEach(() => jest.useRealTimers());
const live = () => runs.filter(r => r.live);

test('instants: dense at both ends, in order, first and last included', () => {
  const t = sampleTimes(1000, [{start: 1000, end: 11000}]);
  expect(t[0]).toBe(1000);
  expect(t[t.length - 1]).toBe(11000);
  expect(t[1] - t[0]).toBe(16);
  expect(t.every((x, i) => !i || x > t[i - 1])).toBe(true);
  expect(t.length).toBeLessThan(150);
});

test('two values at once make one curve, and are left as they were', () => {
  const a = new Value(0);
  const b = new Value(100);
  a._animation = {...timing(-200, 200), _fromValue: 0};
  b._animation = {...timing(0, 100), _fromValue: 100};
  const sum = {_a: a, _b: b, __getValue: () => a._value + b._value};
  const {frames, ms} = keyframes({transform: [{translateX: sum}]}, [a, b], 1000);
  expect(ms).toBe(200);
  expect(frames[0]).toEqual({offset: 0, transform: 'translateX(100px)'});
  expect(frames[frames.length - 1]).toEqual({offset: 1, transform: 'translateX(-200px)'});
  expect(a._value).toBe(0);
  expect(timingAt(a._animation, 1100)).toBe(-100);
});

// Whether this environment has Element.animate decides how a driver moves.
const g = globalThis as any;
describe('driver', () => {
  let D: typeof Driver;
  beforeAll(() => {
    g.Element = class {
      animate() {}
    };
    jest.isolateModules(() => {
      const m = require('../web/compositor');
      D = m.Driver;
      m.patchValue(Value);
    });
  });
  afterAll(() => delete g.Element);

  const make = (...v: Value[]) => {
    const d = new D(() => el);
    d.set({transform: v.map(x => ({translateX: x}))});
    return d;
  };

  test('one run for a whole animation, however many ticks', () => {
    const x = new Value(0);
    make(x);
    expect(el.style.transform).toBe('translateX(0px)');
    x.animate(timing(-300, 300));
    for (let i = 0; i < 10; i++) {
      jest.advanceTimersByTime(16);
      x._value -= 16;
      x.tick();
    }
    expect(runs).toHaveLength(1);
    expect(runs[0].duration).toBe(300);
  });

  test('stopped, it is where the screen shows it, not at the last tick', () => {
    const x = new Value(0);
    make(x);
    x.animate(timing(-300, 300));
    jest.advanceTimersByTime(150); // a long frame: no tick
    let at = 0;
    x.stopAnimation(v => (at = v));
    expect(at).toBe(-150);
    expect(live()).toHaveLength(0);
    expect(el.style.transform).toBe('translateX(-150px)');
  });

  test('one that waits, and a still value moved during a run', () => {
    const x = new Value(0);
    const y = new Value(5);
    make(x, y);
    const late = timing(-100, 100, 50);
    x.animate(late);
    expect(runs).toHaveLength(0);
    jest.advanceTimersByTime(50);
    late._startTime = Date.now();
    x.tick();
    expect(live()).toHaveLength(1);
    y.setValue(9);
    expect(runs).toHaveLength(2);
    expect(live()[0].frames[0].transform).toContain('translateX(9px)');
  });

  test('done, the plain style takes over', () => {
    const x = new Value(0);
    make(x);
    x.animate(timing(-300, 300));
    runs[0].onfinish();
    expect(live()).toHaveLength(1);
    x._value = -300;
    x._animation = null;
    jest.advanceTimersByTime(150);
    expect(live()).toHaveLength(0);
    expect(el.style.transform).toBe('translateX(-300px)');
  });
});
