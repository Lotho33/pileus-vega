import {clearNumberings, noteNumbering, numberingOf} from '../src/core/episodeNumbering';
import {EpisodeNumbering} from '../src/gen/media';

// Every answer noted (search pages, browse, CW, details) lands in a
// module-level Map that production code never clears: on a TV left on for
// days it has to stop growing.
const SERIES = 4000;

describe('episode numbering cache', () => {
  beforeEach(clearNumberings);

  it('evicts the oldest series instead of growing without limit', () => {
    for (let i = 0; i < SERIES; i++) {
      noteNumbering('plg', `s${i}`, EpisodeNumbering.EPISODE_NUMBERING_SEASONAL);
    }
    expect(numberingOf('plg', `s${SERIES - 1}`)).toBe(EpisodeNumbering.EPISODE_NUMBERING_SEASONAL);
    expect(numberingOf('plg', 's0')).toBe(EpisodeNumbering.EPISODE_NUMBERING_UNSPECIFIED);
  });

  it('keeps a series that is noted again', () => {
    for (let i = 0; i < SERIES; i++) {
      noteNumbering('plg', `s${i}`, EpisodeNumbering.EPISODE_NUMBERING_SEASONAL);
    }
    noteNumbering('plg', 'again', EpisodeNumbering.EPISODE_NUMBERING_ABSOLUTE);
    noteNumbering('plg', 'again', EpisodeNumbering.EPISODE_NUMBERING_ABSOLUTE);
    expect(numberingOf('plg', 'again')).toBe(EpisodeNumbering.EPISODE_NUMBERING_ABSOLUTE);
  });
});
