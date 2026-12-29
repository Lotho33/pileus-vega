// "Salta la sigla da solo": when the opening or the recap under the playhead
// is skipped without a key press. Fed with the position while the video is
// really playing, so the count is playback time: a pause or a buffering stops
// it. The ending is not its business: that is the next episode's countdown.

import type {SkipInterval} from './episodes';

/** A step longer than this between two ticks is a seek (ticks come every
 * 0.25-1 s, up to 2× speed). */
const JUMP_SEC = 4;
/** The skip button goes away a second early (activeSkip): the count must end by then. */
const BUTTON_TAIL_SEC = 1;

const keyOf = (i: SkipInterval) => `${i.type}:${i.start}`;

export interface AutoSkipTick {
  /** Seconds left before the skip, null when none is coming. */
  left: number | null;
  /** Skip now, to here. */
  seekTo?: number;
}

export class AutoSkip {
  /** Already skipped, cancelled or played through: never again by itself. */
  private done = new Set<string>();
  private cur: {key: string; from: number; last: number} | null = null;

  /** Another episode. A reopened stream or another source keeps what was done. */
  reset() {
    this.done.clear();
    this.cur = null;
  }

  /** The user chose (skipped, went back, closed the button): not by itself any more. */
  settle(interval: SkipInterval) {
    this.done.add(keyOf(interval));
    this.cur = null;
  }

  /** «Subito» is about to skip this one: its button must not even appear. */
  skipsAtOnce(interval: SkipInterval, sec: number): boolean {
    return sec === 0 && interval.type !== 'ed' && !this.done.has(keyOf(interval));
  }

  tick(pos: number, interval: SkipInterval | null, sec: number): AutoSkipTick {
    const target = interval && interval.type !== 'ed' ? interval : null;
    const key = target ? keyOf(target) : '';
    if (this.cur && this.cur.key !== key) {
      // Left behind: coming back to it is to watch it.
      this.done.add(this.cur.key);
      this.cur = null;
    }
    if (!target || this.done.has(key)) {
      return {left: null};
    }
    // Entered it, or moved inside it: the count starts from here.
    if (!this.cur || pos < this.cur.last || pos - this.cur.last > JUMP_SEC) {
      this.cur = {key, from: pos, last: pos};
    }
    this.cur.last = pos;
    if (sec < 0 || target.end - BUTTON_TAIL_SEC - this.cur.from < sec) {
      return {left: null};
    }
    const left = sec - (pos - this.cur.from);
    if (left > 0) {
      return {left: Math.ceil(left)};
    }
    this.settle(target);
    return {left: null, seekTo: target.end};
  }
}
