import {adaptiveInfo, hasVideo, parseVariants} from '../web/hlsMaster';

const MASTER = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=128000,CODECS="mp4a.40.2"
audio.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=854x480,CODECS="avc1.4d401e,mp4a.40.2",FRAME-RATE=25
480.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2"
720.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"
1080.m3u8
`;

describe('hlsMaster', () => {
  it('reads the variants', () => {
    const v = parseVariants(MASTER);
    expect(v.map(x => x.height)).toEqual([0, 480, 720, 1080]);
    expect(v[1]).toMatchObject({bandwidth: 1500000, width: 854, frameRate: 25});
  });

  it('tells audio-only variants apart', () => {
    expect(parseVariants(MASTER).map(hasVideo)).toEqual([false, true, true, true]);
  });

  it('caps by height, never offering the audio-only variant', () => {
    const v = parseVariants(MASTER);
    expect(adaptiveInfo(v, 0)).toBe('BITRATES=1500000~6000000|STARTBITRATE=HIGHEST');
    expect(adaptiveInfo(v, 720)).toBe('BITRATES=1500000~3000000|STARTBITRATE=HIGHEST');
    expect(adaptiveInfo(v, 0, 1080)).toBe('BITRATES=6000000~6000000|STARTBITRATE=HIGHEST');
  });

  it('keeps the lowest video variant when the cap is under all of them', () => {
    expect(adaptiveInfo(parseVariants(MASTER), 360)).toBe('BITRATES=1500000~1500000|STARTBITRATE=HIGHEST');
  });

  it('gives nothing for a media playlist', () => {
    expect(parseVariants('#EXTM3U\n#EXTINF:6,\nseg1.ts\n')).toEqual([]);
    expect(adaptiveInfo([], 0)).toBe('');
  });
});

describe('parseRenditions', () => {
  it('keeps audio and subtitle renditions in order, with their names', () => {
    const {parseRenditions} = require('../web/hlsMaster');
    const r = parseRenditions(`#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Italiano",LANGUAGE="ita",DEFAULT=YES,URI="a1.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="English",LANGUAGE="eng",URI="s1.m3u8"
#EXT-X-MEDIA:TYPE=CLOSED-CAPTIONS,GROUP-ID="c",NAME="CC",INSTREAM-ID="CC1"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="Forzati",LANGUAGE="ita",FORCED=YES,URI="s2.m3u8"
`);
    expect(r).toEqual([
      {type: 'AUDIO', name: 'Italiano', language: 'ita', forced: false},
      {type: 'SUBTITLES', name: 'English', language: 'eng', forced: false},
      {type: 'SUBTITLES', name: 'Forzati', language: 'ita', forced: true},
    ]);
  });
});
