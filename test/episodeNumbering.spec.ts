import {clearNumberings, noteNumbering, numberingOf, numberingOr} from '../src/core/episodeNumbering';
import {EpisodeNumbering} from '../src/gen/media';
import {episodeBadge} from '../src/home/model';
import {seasonLabel} from '../src/details/format';

const ABS = EpisodeNumbering.EPISODE_NUMBERING_ABSOLUTE;
const SEAS = EpisodeNumbering.EPISODE_NUMBERING_SEASONAL;
const NONE = EpisodeNumbering.EPISODE_NUMBERING_UNSPECIFIED;

describe('episodeBadge with the server numbering', () => {
  it('absolute: "Ep. N" even under 100 episodes', () => {
    expect(episodeBadge(1, 5, ABS)).toBe('Ep. 5');
    expect(episodeBadge(4, 350, ABS)).toBe('Ep. 350');
    expect(episodeBadge(0, 0, ABS)).toBe('');
  });
  it('seasonal: never guessed as a block', () => {
    expect(episodeBadge(2, 101, SEAS)).toBe('S2 · E101');
  });
  it('unspecified keeps the old rule', () => {
    expect(episodeBadge(4, 350)).toBe('Ep. 350');
    expect(episodeBadge(1, 5)).toBe('S1 · E5');
  });
});

describe('numbering registry', () => {
  beforeEach(clearNumberings);
  it('keyed by plugin and series; unspecified never overwrites', () => {
    noteNumbering('au', 's1', ABS);
    noteNumbering('au', 's1', NONE);
    expect(numberingOf('au', 's1')).toBe(ABS);
    expect(numberingOf('vix', 's1')).toBe(NONE);
    expect(numberingOr(NONE, 'au', 's1')).toBe(ABS);
    expect(numberingOr(SEAS, 'au', 's1')).toBe(SEAS);
  });
});

describe('seasonLabel of an episode range', () => {
  it('uses first/last when the plugin gave no label', () => {
    const s = {
      number: 2, label: '', directoryId: '', posterUrl: '', year: 0, episodeCount: 0, overview: '', airDate: '',
      kind: 1, firstEpisode: 101, lastEpisode: 200,
    };
    expect(seasonLabel([s], 0)).toBe('Ep. 101–200');
  });
});
