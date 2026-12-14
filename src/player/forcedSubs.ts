// Forced subtitles: the track that only carries what the audio doesn't say
// in its own language (signs, a line in another language). It belongs to the
// audio being heard, so the player turns on the forced track of that language
// by itself — on load and when the audio track changes — unless the viewer
// has picked subtitles.

import type {Track} from './shakaEngine';

// Language names and codes the streams use, down to one key.
const KEYS: Record<string, string> = {
  it: 'it',
  ita: 'it',
  italian: 'it',
  italiano: 'it',
  en: 'en',
  eng: 'en',
  english: 'en',
  inglese: 'en',
  ja: 'ja',
  jpn: 'ja',
  jap: 'ja',
  japanese: 'ja',
  giapponese: 'ja',
  es: 'es',
  spa: 'es',
  spanish: 'es',
  spagnolo: 'es',
  fr: 'fr',
  fra: 'fr',
  fre: 'fr',
  french: 'fr',
  francese: 'fr',
  de: 'de',
  deu: 'de',
  ger: 'de',
  german: 'de',
  tedesco: 'de',
  ko: 'ko',
  kor: 'ko',
  korean: 'ko',
  coreano: 'ko',
  pt: 'pt',
  por: 'pt',
  portuguese: 'pt',
  portoghese: 'pt',
};

/** "ita", "it-IT", "Italiano · AAC" → "it"; '' when unknown. */
export function langKey(lang: string): string {
  const head = lang
    .toLowerCase()
    .trim()
    .split(/[-_\s·(]/)[0];
  return KEYS[head] ?? (head.length === 2 ? head : '');
}

export function isForced(t: Track): boolean {
  return !!t.forced || /\b(forced|forzat[io])\b/i.test(t.label);
}

/**
 * The forced subtitle track for `audioLang` ("it", "ita", a label…), or null.
 * AVPlay names some only "forced-ita": the language is read from the label too.
 */
export function forcedTrackFor(text: Track[], audioLang: string): Track | null {
  const want = langKey(audioLang);
  if (!want) {
    return null;
  }
  return (
    text.find(t => isForced(t) && (langKey(t.language) || langKey(t.label.replace(/^forced[-_\s]*/i, ''))) === want) ??
    null
  );
}

/** The language being heard: the active audio track's, else the source's ("Italiano"). */
export function heardLanguage(audio: Track[], sourceLabel: string): string {
  const a = audio.find(t => t.active);
  return (
    (a && (langKey(a.language) || langKey(a.label))) || langKey(sourceLabel) || (/\bita/i.test(sourceLabel) ? 'it' : '')
  );
}
