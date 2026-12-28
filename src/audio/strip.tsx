// The sliding strips of the music pages (a row of covers, the rows one under
// the other, the songs), on the same engine as the film rows (home/rowGlide):
// a press eases, an arrow held down runs on at one speed and brakes when it is
// let go. A glide per step, however shaped, went by jerks: the steps come at
// uneven times.

import React, {memo, ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore} from 'react';
import type {StyleProp, ViewStyle} from 'react-native';
import {motionOn} from '../core/motion';
import {RowGlide, RowStrip, useRowGlide} from '../home/rowGlide';

const GLIDE_MS = 260;
/** How much longer than asked a step may take before it is no pace at all. */
const SLACK_MS = 110;
/** The remotes' repeat, about: steps fall on one. */
const REPEAT_MS = 100;
/** Held, but nothing heard for this long: the release got lost. */
const LOST_MS = 450;

/** The arrow of the page, held down or not; the strips go by it. */
export const holding = {
  held: false,
  /** The time from a step to the next. */
  ms: 0,
  releases: new Set<() => void>(),
  lost: null as ReturnType<typeof setTimeout> | null,

  /** A step: `since` the one before, asked for every `pace` ms at most. */
  step(held: boolean, since: number, pace: number) {
    // The first repeat comes after the remote's own delay.
    holding.ms =
      held && holding.held ? Math.max(pace, Math.min(pace + SLACK_MS, since)) : Math.ceil(pace / REPEAT_MS) * REPEAT_MS;
    holding.held = held;
  },
  /** Any repeat of the held key, one that makes no step too. */
  heard() {
    if (holding.lost) {
      clearTimeout(holding.lost);
    }
    holding.lost = holding.held ? setTimeout(holding.release, LOST_MS) : null;
  },
  release() {
    if (holding.lost) {
      clearTimeout(holding.lost);
      holding.lost = null;
    }
    if (holding.held) {
      holding.held = false;
      holding.releases.forEach(f => f());
    }
  },
};

export interface StripAt {
  stride: number;
  /** The first item in view. */
  lead: number;
  /** The last `lead` there can be. */
  max: number;
  /**
   * Where the strip may stop: items in view, kept beyond the cursor, and the
   * cursor. Absent: only at `lead`.
   */
  view?: {fit: number; margin: number; focus: number};
}

/** Moves a strip to `at`. `onStop`: let go, it stopped at another `lead`. */
export function useStrip(at: StripAt, onStop?: (lead: number) => void): RowGlide {
  const {stride, lead, max} = at;
  const glide = useRowGlide({
    behindMax: 1.6,
    aheadMax: 0.6,
    endEase: stride * 0.6,
    startEase: stride * 0.5,
    stopMinMs: 120,
    stopMaxMs: 520,
  });
  const now = useRef({at, onStop});
  now.current = {at, onStop};
  const was = useRef<number | null>(null);
  useLayoutEffect(() => {
    const from = was.current;
    was.current = lead;
    if (from === lead) {
      return;
    }
    if (from === null || !motionOn('carouselGlide')) {
      glide.jump(-lead * stride);
    } else if (holding.held) {
      const dir = lead > from ? 1 : -1;
      glide.hold(dir, dir > 0 ? -max * stride : 0, stride / holding.ms, -lead * stride, stride, () => {});
    } else {
      glide.slide(-lead * stride, GLIDE_MS, () => {});
    }
  }, [glide, lead, max, stride]);
  useEffect(() => {
    const release = () => {
      const {at: a, onStop: stopped} = now.current;
      const v = a.view ?? {fit: 1, margin: 0, focus: a.lead};
      glide.release(
        {stride: a.stride, slots: a.max + v.fit, minAhead: 0.33, ...v},
        f => {
          if (f !== a.lead) {
            was.current = f; // it is on its way there already
            stopped?.(f);
          }
        },
        () => {},
      );
    };
    holding.releases.add(release);
    return () => void holding.releases.delete(release);
  }, [glide]);
  return glide;
}

const Moving = memo(RowStrip);

function cellStore(first: ReactNode) {
  let cells = first;
  const subs = new Set<() => void>();
  return {
    get: () => cells,
    set(next: ReactNode) {
      cells = next;
      subs.forEach(f => f());
    },
    subscribe(f: () => void) {
      subs.add(f);
      return () => void subs.delete(f);
    },
  };
}
const Cells = ({store}: {store: ReturnType<typeof cellStore>}) => (
  <>{useSyncExternalStore(store.subscribe, store.get)}</>
);

/** What slides. New cells are drawn without drawing the strip again: done
 *  while it glides, Vega showed it for a frame where JS last knew it. */
export function Strip({
  glide,
  vertical,
  style,
  children,
}: {
  glide: RowGlide;
  vertical?: boolean;
  /** Keep it the same object from a render to the next. */
  style: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const [store] = useState(() => cellStore(children));
  const [cells] = useState(() => <Cells store={store} />);
  useLayoutEffect(() => store.set(children), [store, children]);
  return (
    <Moving glide={glide} vertical={vertical} style={style}>
      {cells}
    </Moving>
  );
}
