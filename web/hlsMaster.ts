// The variants of an HLS master playlist, as far as the AVPlay engine needs
// them: AVPlay chooses among bitrates (ADAPTIVE_INFO), the app's settings
// speak heights ("Qualità video massima", the quality menu). Not a player:
// just the #EXT-X-STREAM-INF attributes.

export interface Variant {
  bandwidth: number;
  width: number;
  height: number;
  frameRate: number;
  codecs: string;
}

/** Attribute list of a tag line: KEY=value pairs, values maybe quoted. */
function attrs(line: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    out[m[1]] = m[2].replace(/^"|"$/g, '');
  }
  return out;
}

/** [] for a media playlist (or anything that isn't a master playlist). */
export function parseVariants(text: string): Variant[] {
  const out: Variant[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('#EXT-X-STREAM-INF:')) {
      continue;
    }
    const a = attrs(line.slice('#EXT-X-STREAM-INF:'.length));
    const [w, h] = (a.RESOLUTION ?? '').split('x').map(Number);
    out.push({
      bandwidth: Number(a.BANDWIDTH) || Number(a['AVERAGE-BANDWIDTH']) || 0,
      width: w || 0,
      height: h || 0,
      frameRate: Number(a['FRAME-RATE']) || 0,
      codecs: a.CODECS ?? '',
    });
  }
  return out;
}

/** Whether a variant carries video (an audio-only one has no RESOLUTION and only mp4a codecs). */
export function hasVideo(v: Variant): boolean {
  if (v.height > 0) {
    return true;
  }
  return !!v.codecs && v.codecs.split(',').some(c => !/^\s*(mp4a|ac-3|ec-3|opus|mp3|flac)/i.test(c));
}

/**
 * AVPlay's ADAPTIVE_INFO for the video variants at or under `maxHeight`
 * (0 = no cap), or exactly at `onlyHeight` (a fixed quality from the menu):
 * the bitrate range to pick from, starting at the top of it. Starting high
 * also keeps the TV off an audio-only variant, which it rejects as an
 * unsupported format (seen in the Flutter Tizen build). '' when the
 * playlist gives nothing to go by.
 */
export function adaptiveInfo(variants: Variant[], maxHeight: number, onlyHeight = 0): string {
  const video = variants.filter(hasVideo).filter(v => v.bandwidth > 0);
  if (!video.length) {
    return '';
  }
  let pick = video;
  if (onlyHeight > 0) {
    pick = video.filter(v => v.height === onlyHeight);
  } else if (maxHeight > 0) {
    const under = video.filter(v => !v.height || v.height <= maxHeight);
    pick = under.length ? under : [video.reduce((a, b) => (a.bandwidth < b.bandwidth ? a : b))];
  }
  if (!pick.length) {
    return '';
  }
  const lo = Math.min(...pick.map(v => v.bandwidth));
  const hi = Math.max(...pick.map(v => v.bandwidth));
  return `BITRATES=${lo}~${hi}|STARTBITRATE=HIGHEST`;
}

export interface Rendition {
  type: 'AUDIO' | 'SUBTITLES';
  name: string;
  language: string;
  forced: boolean;
}

/**
 * The master playlist's audio and subtitle renditions, in playlist order:
 * AVPlay lists the same tracks in that order but only by language code
 * ("ita", "forced-"), so the names come from here.
 */
export function parseRenditions(text: string): Rendition[] {
  const out: Rendition[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('#EXT-X-MEDIA:')) {
      continue;
    }
    const a = attrs(line.slice('#EXT-X-MEDIA:'.length));
    if (a.TYPE !== 'AUDIO' && a.TYPE !== 'SUBTITLES') {
      continue;
    }
    out.push({type: a.TYPE, name: a.NAME ?? '', language: a.LANGUAGE ?? '', forced: a.FORCED === 'YES'});
  }
  return out;
}
