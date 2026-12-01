import {codecFamily, FamilyCriteria, sameFamily} from '../src/player/adaptationSet';

// Variants shaped like Shaka's: a rendition not loaded yet carries the
// fallback MIME type video/mp4, a loaded one its real video/mp2t.
function variant(height: number, mime: string, lang = 'it', vcodec = 'avc1.640028') {
  return {
    language: lang,
    bandwidth: height * 2000,
    audio: {language: lang, label: lang, channelsCount: 2, spatialAudio: false, groupId: 'audio', roles: [], codecs: 'mp4a.40.2'},
    video: {height, mimeType: mime, codecs: vcodec, roles: []},
  };
}

// shaka.media.AdaptationSet as the criteria uses it.
class FakeSet {
  readonly items: any[];
  constructor(root: any, items: any[], public compareCodecs = true) {
    this.items = [root, ...items.filter(v => v !== root)];
  }
  values() {
    return this.items.values();
  }
}

// PreferenceBasedCriteria splitting on MIME type, as Shaka's does.
function base() {
  return {
    cfg: null as any,
    configure(c: any) {
      this.cfg = c;
    },
    getConfiguration() {
      return this.cfg;
    },
    create(vs: any[]) {
      const lang = vs.filter(v => v.language === 'it');
      const root = lang[0];
      return new FakeSet(root, lang.filter(v => v.video.mimeType === root.video.mimeType));
    },
  };
}

describe('ABR adaptation set', () => {
  it('codec families ignore profile and order', () => {
    expect(codecFamily('avc1.640028, mp4a.40.2')).toBe('avc1,mp4a');
    expect(codecFamily('mp4a.40.5,avc1.4d401f')).toBe('avc1,mp4a');
    expect(codecFamily('')).toBe('');
  });

  it('keeps every quality of the same audio together whatever MIME type was guessed', () => {
    const v480 = variant(480, 'video/mp4');
    const v720 = variant(720, 'video/mp2t');
    const v1080 = variant(1080, 'video/mp4');
    const en720 = variant(720, 'video/mp4', 'en');
    const c = new FamilyCriteria(base(), FakeSet);
    const set = c.create([v480, en720, v720, v1080]);
    expect(Array.from(set.values())).toEqual([v480, v1080, v720]);
    expect((set as FakeSet).compareCodecs).toBe(false);
    expect(c.getLastAdaptationSet()).toBe(set);
  });

  it('never mixes codec families or audio tracks', () => {
    const root = variant(720, 'video/mp2t');
    expect(sameFamily(root, variant(1080, 'video/mp4', 'it', 'hvc1.1.6.L120.90'))).toBe(false);
    expect(sameFamily(root, variant(1080, 'video/mp4', 'en'))).toBe(false);
    const surround = variant(1080, 'video/mp4');
    surround.audio.channelsCount = 6;
    expect(sameFamily(root, surround)).toBe(false);
    expect(sameFamily(root, variant(1080, 'video/mp4'))).toBe(true);
  });

  it("leaves Shaka's set alone when it already has everything", () => {
    const a = variant(480, 'video/mp2t');
    const b = variant(720, 'video/mp2t');
    const inner = base();
    const c = new FamilyCriteria(inner, FakeSet);
    const set = c.create([a, b]);
    expect((set as FakeSet).compareCodecs).toBe(true);
    c.configure({language: 'it'});
    expect(c.getConfiguration()).toEqual({language: 'it'});
  });
});
