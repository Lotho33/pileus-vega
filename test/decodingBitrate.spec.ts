import {ignoreBitrateRefusals} from '../src/player/decodingBitrate';

const film = (bitrate: number, codec = 'avc1.640029') => ({
  type: 'media-source',
  video: {contentType: `video/mp4; codecs="${codec}"`, width: 1920, height: 803, bitrate, framerate: 24},
  audio: {contentType: 'audio/mp4; codecs="mp4a.40.2"', bitrate},
});

/** The Fire TV: H.264 only, and nothing declared above 20 Mbit/s. */
const fireTv = () => {
  const asked: any[] = [];
  return {
    asked,
    decodingInfo: async (c: any) => {
      asked.push(c);
      return {supported: c.video.contentType.includes('avc1') && c.video.bitrate <= 20_000_000};
    },
  };
};

describe('ignoreBitrateRefusals', () => {
  it('accepts a format refused only for its bitrate', async () => {
    const mc = fireTv();
    ignoreBitrateRefusals(mc);
    expect(await mc.decodingInfo(film(20_640_000))).toEqual({supported: true});
    expect(mc.asked[1].audio).toEqual(film(20_640_000).audio);
  });

  it('keeps refusing a format the device cannot read', async () => {
    const mc = fireTv();
    ignoreBitrateRefusals(mc);
    expect(await mc.decodingInfo(film(20_640_000, 'dvh1.05.06'))).toEqual({supported: false});
  });

  it('asks once when the answer is yes, or the bitrate is plain', async () => {
    const mc = fireTv();
    ignoreBitrateRefusals(mc);
    await mc.decodingInfo(film(15_000_000));
    await mc.decodingInfo(film(8_000_000, 'dvh1.05.06'));
    expect(mc.asked).toHaveLength(2);
  });

  it('does nothing without decodingInfo', () => {
    expect(() => ignoreBitrateRefusals(undefined)).not.toThrow();
  });
});
