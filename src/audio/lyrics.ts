// The words of a song (pileus-player's features/audio/lyrics.dart): the
// plugin gives a `lyrics_url` in GetDetails, which answers LRC, plain text or
// LRCLIB's JSON.

import {mycelium} from '../core/api';
import type {AudioTrack} from './track';

export interface Lyrics {
  /** `at` in seconds; -1 on every line when the words carry no timing. */
  lines: {at: number; text: string}[];
  synced: boolean;
}

const STAMP = /\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

export function parseLyrics(text: string): Lyrics | null {
  const timed: Lyrics['lines'] = [];
  const plain: Lyrics['lines'] = [];
  for (const raw of text.split(/\r?\n/)) {
    const words = raw.replace(STAMP, '').trim();
    let stamps = 0;
    raw.replace(STAMP, (_, m, s, f) => {
      stamps++;
      timed.push({at: Number(m) * 60 + Number(s) + Number(`0.${f ?? 0}`), text: words});
      return '';
    });
    // "[ar:…]" and the like: file tags, not words.
    if (!stamps && !/^\[[a-z]+:.*\]$/.test(words)) {
      plain.push({at: -1, text: words});
    }
  }
  if (timed.length) {
    return {lines: timed.sort((a, b) => a.at - b.at), synced: true};
  }
  while (plain.length && !plain[plain.length - 1].text) {
    plain.pop();
  }
  return plain.length ? {lines: plain, synced: false} : null;
}

/**
 * In a list, timed words count only for a version as long as the one playing:
 * those of a live take would run out of step.
 */
export function lyricsFromBody(body: string, duration: number): Lyrics | null {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return parseLyrics(body);
  }
  const entries = (Array.isArray(json) ? json : [json]).filter(e => e && typeof e === 'object') as Record<
    string,
    unknown
  >[];
  const off = (e: Record<string, unknown>) =>
    typeof e.duration === 'number' && duration > 0 ? Math.abs(e.duration - duration) : 0;
  entries.sort((a, b) => off(a) - off(b));
  const timed = entries.find(e => typeof e.syncedLyrics === 'string' && e.syncedLyrics.trim() && off(e) <= 3);
  if (timed) {
    return parseLyrics(timed.syncedLyrics as string);
  }
  const plain = entries.find(e => typeof e.plainLyrics === 'string' && e.plainLyrics.trim());
  return plain ? parseLyrics(plain.plainLyrics as string) : null;
}

/** The line being sung at `t`, -1 before the first. */
export function lineAt(l: Lyrics, t: number): number {
  if (!l.synced) {
    return -1;
  }
  let i = -1;
  while (i + 1 < l.lines.length && l.lines[i + 1].at <= t) {
    i++;
  }
  return i;
}

export async function fetchLyrics(t: AudioTrack, duration: number): Promise<Lyrics | null> {
  const d = await mycelium.getDetails(t.pluginId, t.id);
  const url = d.music?.lyricsUrl ?? '';
  if (!/^https?:\/\//.test(url)) {
    return null;
  }
  const r = await fetch(url);
  return r.ok ? lyricsFromBody(await r.text(), duration || t.duration) : null;
}
