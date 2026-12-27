// A song in AAC arrives as a fragmented MP4 (one `moof` every ten seconds,
// indexed by a `sidx`). Samsung's players read such a file as plain MP4 and
// stop at the end of the first fragment ("10.02 s", then silence); Vega's
// stays on the spinner. Through MSE
// the same bytes play whole, so the file gets a one-track DASH manifest that
// points Shaka at its own index.

const HEAD_BYTES = 4096;
const TIMEOUT_MS = 5000;

const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const name = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

function find(b: Uint8Array, what: string, from: number, to: number): number {
  for (let i = from; i + 4 <= to; i++) {
    if (name(b, i) === what) {
      return i;
    }
  }
  return -1;
}

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The manifest for a file starting with `b`, null unless it is indexed, audio-only AAC in fragments. */
export function audioManifest(b: Uint8Array, url: string): string | null {
  if (b.length < 16 || name(b, 4) !== 'ftyp') {
    return null;
  }
  let moov: [number, number] | null = null;
  let sidx: [number, number] | null = null;
  for (let o = 0; o + 8 <= b.length; ) {
    const size = u32(b, o);
    const kind = name(b, o + 4);
    if (size < 8 || kind === 'moof' || kind === 'mdat') {
      break;
    }
    if (kind === 'moov') {
      moov = [o, o + size];
    } else if (kind === 'sidx') {
      sidx = [o, o + size];
    }
    o += size;
  }
  if (!moov || !sidx || sidx[0] < moov[1] || moov[1] > b.length) {
    return null;
  }
  const has = (what: string) => find(b, what, moov![0], moov![1]);
  const mvhd = has('mvhd');
  if (has('mvex') < 0 || has('mp4a') < 0 || has('vide') >= 0 || mvhd < 0 || b[mvhd + 4] !== 0) {
    return null;
  }
  // Version 0: flags, created, modified, then timescale and duration.
  const scale = u32(b, mvhd + 16);
  const seconds = scale > 0 ? u32(b, mvhd + 20) / scale : 0;
  if (!(seconds > 0)) {
    return null;
  }
  return (
    '<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" minBufferTime="PT2S" ' +
    `profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" mediaPresentationDuration="PT${seconds.toFixed(3)}S">` +
    '<Period><AdaptationSet contentType="audio" mimeType="audio/mp4" codecs="mp4a.40.2">' +
    `<Representation id="1" bandwidth="128000"><BaseURL>${escapeXml(url)}</BaseURL>` +
    `<SegmentBase indexRange="${sidx[0]}-${sidx[1] - 1}"><Initialization range="0-${sidx[0] - 1}"/></SegmentBase>` +
    '</Representation></AdaptationSet></Period></MPD>'
  );
}

export const DASH_TYPE = 'application/dash+xml';
export const isManifestUri = (url: string) => url.startsWith(`data:${DASH_TYPE}`);

/** The manifest as a data: address when `url` is such a file; null also when it can't be told. */
export async function fragmentedAudio(url: string, headers?: Record<string, string>): Promise<string | null> {
  // mycelium's proxy only: it serves byte ranges, and a film elsewhere is not asked twice.
  if (!/\/proxy\/segment/.test(url)) {
    return null;
  }
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {headers: {...headers, Range: `bytes=0-${HEAD_BYTES - 1}`}, signal: stop.signal});
    if (res.status !== 206) {
      stop.abort(); // the whole file is coming: don't download it here
      return null;
    }
    const xml = audioManifest(new Uint8Array(await res.arrayBuffer()), url);
    return xml && `data:${DASH_TYPE},${encodeURIComponent(xml)}`;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
