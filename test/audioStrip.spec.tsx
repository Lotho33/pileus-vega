// The music pages' strips under a held arrow whose steps come at uneven times
// (measured on the Samsung: 350-1300 px/s from a card to the next).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {View} from 'react-native';
import {holding, Strip, StripAt, useStrip} from '../src/audio/strip';

const STRIDE = 250;
const MAX = 40;
let at: number;
let stopped: number[];
let redraw: () => void;
let glide: {pos: {_value: number}; inner: {__getValue: () => number}};
const x = () => -(glide.pos._value + glide.inner.__getValue());

function Probe({view}: {view?: StripAt['view']}) {
  const [, set] = React.useState(0);
  redraw = () => set(n => n + 1);
  const p: StripAt = {stride: STRIDE, lead: at, max: MAX};
  if (view) {
    p.view = {...view, focus: at + view.focus};
  }
  const g = useStrip(p, f => stopped.push(f));
  glide = g as never;
  return (
    <Strip glide={g} vertical style={null}>
      <View />
    </Strip>
  );
}

let tree: TestRenderer.ReactTestRenderer;
const open = (view?: StripAt['view']) => {
  at = 0;
  stopped = [];
  act(() => {
    tree = TestRenderer.create(<Probe view={view} />);
  });
};
const sleep = (ms: number) => act(async () => void (await new Promise<void>(r => setTimeout(() => r(), ms))));
const step = (held: boolean, since: number) =>
  act(() => {
    holding.step(held, since, 150);
    holding.heard();
    at = Math.min(MAX, at + 1);
    redraw();
  });
afterEach(() => {
  holding.release();
  act(() => tree.unmount());
});

const UNEVEN = [190, 260, 160, 230, 170, 240, 180, 200, 250, 160];

test('uneven steps, one speed; let go, it stops on a card', async () => {
  open();
  step(false, 1000);
  await sleep(300);
  step(true, 500);
  const speeds: number[] = [];
  for (const [i, ms] of UNEVEN.entries()) {
    const from = {x: x(), t: Date.now()};
    await sleep(ms);
    if (i > 1) {
      speeds.push((x() - from.x) / (Date.now() - from.t));
    }
    // It trails the cursor a little and never runs off.
    expect(at * STRIDE - x()).toBeGreaterThan(-0.8 * STRIDE);
    expect(at * STRIDE - x()).toBeLessThan(2.4 * STRIDE);
    step(true, ms);
  }
  const mean = speeds.reduce((a, b) => a + b) / speeds.length;
  expect(Math.min(...speeds)).toBeGreaterThan(mean * 0.7);
  expect(Math.max(...speeds)).toBeLessThan(mean * 1.35);
  act(() => holding.release());
  await sleep(650);
  expect(x()).toBeCloseTo(at * STRIDE, 0);
});

test('a row of covers may stop a card further on, and says so', async () => {
  open({fit: 7, margin: 1, focus: 5});
  step(false, 1000);
  await sleep(300);
  for (let i = 0; i < 4; i++) {
    step(true, 200);
    await sleep(200);
  }
  act(() => holding.release());
  await sleep(650);
  const end = x() / STRIDE;
  expect(end).toBeCloseTo(Math.round(end), 1);
  expect(Math.round(end)).toBe(stopped.length ? stopped[stopped.length - 1] : at);
});

test('the songs: let go at any moment, the list never turns back', async () => {
  for (const wait of [20, 70, 120, 170]) {
    open({fit: 7, margin: 1, focus: 3});
    step(false, 1000);
    await sleep(300);
    // As timed on the TV: steps of 200 ms, one that comes late now and then.
    let since = 500;
    for (const ms of [200, 200, 300, 200, 200, wait]) {
      step(true, since);
      await sleep(ms);
      since = ms;
    }
    let last = x();
    act(() => holding.release());
    for (let i = 0; i < 30; i++) {
      await sleep(20);
      expect(x()).toBeGreaterThanOrEqual(last - 0.5);
      last = x();
    }
    expect(last / STRIDE).toBeCloseTo(Math.round(last / STRIDE), 1);
    act(() => tree.unmount());
  }
  open();
}, 20000);

test('the release never came: it stops by itself', async () => {
  open();
  step(false, 1000);
  await sleep(300);
  step(true, 500);
  await sleep(1300);
  expect(holding.held).toBe(false);
  expect(x()).toBeCloseTo(at * STRIDE, 0);
});

test('the end of the strip', async () => {
  open();
  at = MAX - 2;
  act(() => redraw());
  await sleep(320);
  step(false, 1000);
  await sleep(300);
  for (let i = 0; i < 5; i++) {
    step(true, 200);
    await sleep(200);
  }
  expect(x()).toBeCloseTo(MAX * STRIDE, 0);
  act(() => holding.release());
  expect(x()).toBeCloseTo(MAX * STRIDE, 0);
});
