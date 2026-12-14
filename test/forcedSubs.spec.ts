import {forcedTrackFor, heardLanguage, langKey} from '../src/player/forcedSubs';

const t = (id: string, label: string, language: string, extra: object = {}) => ({
  id,
  label,
  language,
  active: false,
  ...extra,
});

describe('forced subtitles', () => {
  test('language keys', () => {
    expect(langKey('ita')).toBe('it');
    expect(langKey('it-IT')).toBe('it');
    expect(langKey('Italiano · AAC')).toBe('it');
    expect(langKey('jpn')).toBe('ja');
    expect(langKey('')).toBe('');
  });

  test('picks the forced track of the language heard', () => {
    const text = [
      t('t1', 'Italiano', 'ita'),
      t('t2', 'Italiano (forced)', 'ita', {forced: true}),
      t('t3', 'English forced', 'eng'),
    ];
    expect(forcedTrackFor(text, 'it')?.id).toBe('t2');
    expect(forcedTrackFor(text, 'eng')?.id).toBe('t3');
    expect(forcedTrackFor(text, 'ja')).toBeNull();
  });

  test('AVPlay names: "forced-ita"', () => {
    expect(
      forcedTrackFor([t('t0', 'ita', 'ita'), t('t5', 'forced-ita', 'forced-ita', {forced: true})], 'ita')?.id,
    ).toBe('t5');
  });

  test('the language heard: active audio, else the source label', () => {
    expect(heardLanguage([{...t('a1', 'English', 'eng'), active: true}], 'Italiano')).toBe('en');
    expect(heardLanguage([], 'Italiano')).toBe('it');
    expect(heardLanguage([], 'ITA')).toBe('it');
    expect(heardLanguage([], '')).toBe('');
  });
});
