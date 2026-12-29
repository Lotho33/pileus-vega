import {parseAutoplay, writeAutoplay} from '../src/core/autoplay';
import {AutoSkip} from '../src/player/autoSkip';
import {nextEpisodeTick, SkipInterval} from '../src/player/episodes';

const blob = (autoplay: unknown) => JSON.stringify({v: 1, autoplay});
const FACTORY = {skipIntroSec: -1, nextEpisodeSec: null};

describe('blocco autoplay', () => {
  it('assente o strano = fabbrica', () => {
    for (const j of ['', 'x', '[]', 'null', blob(3), blob([]), blob({skipIntroSec: 7, nextEpisodeSec: '10'})]) {
      expect(parseAutoplay(j)).toEqual(FACTORY);
    }
  });
  it('legge i valori ammessi', () => {
    expect(parseAutoplay(blob({skipIntroSec: 0, nextEpisodeSec: -1}))).toEqual({skipIntroSec: 0, nextEpisodeSec: -1});
    expect(parseAutoplay(blob({skipIntroSec: 10, nextEpisodeSec: 30}))).toEqual({skipIntroSec: 10, nextEpisodeSec: 30});
  });
  it('conserva il resto, e la fabbrica toglie la chiave', () => {
    const start = JSON.stringify({v: 1, playback: {language: 'it', x: 1}, nuovo: [1], autoplay: {altro: 2}});
    const a = writeAutoplay(start, {skipIntroSec: 5});
    expect(JSON.parse(a)).toEqual({
      v: 1,
      playback: {language: 'it', x: 1},
      nuovo: [1],
      autoplay: {altro: 2, skipIntroSec: 5},
    });
    const b = writeAutoplay(a, {nextEpisodeSec: -1});
    expect(JSON.parse(b).autoplay).toEqual({altro: 2, skipIntroSec: 5, nextEpisodeSec: -1});
    const c = writeAutoplay(writeAutoplay(b, {skipIntroSec: -1}), {nextEpisodeSec: null});
    expect(JSON.parse(c)).toEqual(JSON.parse(start));
    expect(JSON.parse(writeAutoplay(blob({skipIntroSec: 3}), {skipIntroSec: -1}))).toEqual({v: 1});
  });
});

describe('AutoSkip', () => {
  const op: SkipInterval = {type: 'op', start: 60, end: 150};
  const recap: SkipInterval = {type: 'recap', start: 0, end: 60};
  const ed: SkipInterval = {type: 'ed', start: 1300, end: 1390};
  let s: AutoSkip;
  beforeEach(() => {
    s = new AutoSkip();
  });

  it('conta il tempo di riproduzione e salta una volta sola', () => {
    expect(s.tick(60, op, 3)).toEqual({left: 3});
    expect(s.tick(61.5, op, 3)).toEqual({left: 2});
    expect(s.tick(63, op, 3)).toEqual({left: null, seekTo: 150});
    s.tick(150, null, 3);
    expect(s.tick(60, op, 3)).toEqual({left: null});
    s.reset();
    expect(s.tick(60, op, 3)).toEqual({left: 3});
  });
  it('vale per il riassunto, non per la sigla finale', () => {
    expect(s.tick(0, recap, 0).seekTo).toBe(60);
    expect(s.tick(1300, ed, 0)).toEqual({left: null});
  });
  it('un salto a metà sigla fa ripartire il conto da lì', () => {
    s.tick(60, op, 5);
    s.tick(63, op, 5);
    expect(s.tick(100, op, 5)).toEqual({left: 5});
    expect(s.tick(90, op, 5)).toEqual({left: 5});
  });
  it('niente conto se resta meno di quello scelto più un secondo', () => {
    expect(s.tick(144.1, op, 5)).toEqual({left: null});
    s.reset();
    expect(s.tick(144, op, 5)).toEqual({left: 5});
  });
  it('uscita senza saltare, poi rivista: non salta più', () => {
    s.tick(60, op, 10);
    s.tick(200, null, 10);
    expect(s.tick(70, op, 10)).toEqual({left: null});
  });
  it('annullata: non riparte', () => {
    s.tick(60, op, 5);
    s.settle(op);
    expect(s.tick(61, op, 5)).toEqual({left: null});
  });
});

describe('nextEpisodeTick con la scelta del profilo', () => {
  const ed: SkipInterval = {type: 'ed', start: 1300, end: 1390};
  it.each([5, 10, 20, 30] as const)('%i secondi, nella sigla finale e a fine file', n => {
    expect(nextEpisodeTick(1300, 1440, [ed], false, n).bannerSecs).toBe(n);
    expect(nextEpisodeTick(1300 + n, 1440, [ed], false, n).advance).toBe(true);
    expect(nextEpisodeTick(1440 - n - 1, 1440, [], false, n).bannerSecs).toBeNull();
    expect(nextEpisodeTick(1440 - n, 1440, [], false, n).bannerSecs).toBe(n);
    expect(nextEpisodeTick(1440, 1440, [], false, n).advance).toBe(true);
  });
  it('mai: offre e non avanza', () => {
    for (const [pos, manual] of [
      [600, false],
      [1300, true],
      [1380, true],
      [1395, false],
      [1410, true],
      [1440, true],
    ] as const) {
      expect(nextEpisodeTick(pos, 1440, [ed], false, -1)).toEqual({bannerSecs: null, advance: false, manual});
    }
    expect(nextEpisodeTick(1410, 1440, [ed], true, -1).manual).toBe(false);
  });
});
