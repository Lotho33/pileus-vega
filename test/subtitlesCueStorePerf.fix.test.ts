// Regression: CueStore re-derived its dedup Set from every cue already stored
// on each append(), so a long HLS run ran the tag regex once per cue per
// segment (O(N²)), and textAt() ran it again on every 200 ms tick. The store
// must keep the cleaned text (and the dedup keys) of the cues it already has.
import {CueStore, ShakaCue} from '../src/player/subtitles';

const realReplace = String.prototype.replace;
let replaces = 0;

const spyReplace = () => {
  replaces = 0;
  String.prototype.replace = function (this: string, ...args: unknown[]) {
    replaces += 1;
    return Reflect.apply(realReplace, this, args);
  } as typeof String.prototype.replace;
};
const unspyReplace = () => {
  String.prototype.replace = realReplace;
};

/** One cue as Shaka hands it over: tags in the payload, as WebVTT does. */
const cue = (i: number): ShakaCue => ({startTime: i, endTime: i + 1, payload: `<i>Ep ${i}</i>`});

/** 400 segments of 5 cues: what a 2000-cue subtitle track arrives as. */
const appendTrack = (s: CueStore) => {
  for (let seg = 0; seg < 400; seg++) {
    s.append(Array.from({length: 5}, (_, j) => cue(seg * 5 + j)));
  }
};

afterEach(unspyReplace);

describe('CueStore append/textAt cost', () => {
  it('appends 400 segments without re-processing the cues already stored', () => {
    const s = new CueStore();
    s.setTextVisibility(true);
    spyReplace();
    appendTrack(s);
    // Every cue's payload is stripped once, when it arrives: 2000 regexes.
    // Rebuilding the seen-set per segment made it 401000.
    expect(replaces).toBeLessThanOrEqual(2000);
    expect(s.textAt(1.5)).toBe('Ep 1');
    expect(s.textAt(1999.5)).toBe('Ep 1999');
  });

  it('dedupes on the stripped text, not on the raw payload', () => {
    const s = new CueStore();
    s.setTextVisibility(true);
    s.append([{startTime: 1, endTime: 2, payload: '<b>A</b>'}]);
    s.append([{startTime: 1, endTime: 2, payload: '<b>A</b>'}]);
    s.setTextVisibility(true);
    expect(s.textAt(1.5)).toBe('A');
    s.remove(0, 5);
    // The key went away with the cue: appending it again is not a duplicate.
    s.append([{startTime: 1, endTime: 2, payload: '<b>A</b>'}]);
    expect(s.textAt(1.5)).toBe('A');
  });

  it('answers textAt without running the regex again on every tick', () => {
    const s = new CueStore();
    s.setTextVisibility(true);
    s.append(Array.from({length: 200}, (_, i) => cue(i)));
    spyReplace();
    // 200 s at 5 Hz, one cue active per tick.
    for (let t = 0; t < 1000; t++) {
      expect(s.textAt(t / 5)).toBe(`Ep ${Math.floor(t / 5)}`);
    }
    expect(replaces).toBe(0);
  });
});