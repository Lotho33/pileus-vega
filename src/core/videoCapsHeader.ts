// The x-client-caps header (what this device can play), shared by the Vega
// (videoCaps.ts) and web/Tizen (videoCaps.web.ts) detectors. mycelium hands
// it to plugins (client_caps): a media-server plugin sends the original file
// only where it can be shown, and a tailored transcode elsewhere — see
// docs/pileus-contract.md in mycelium.

export type VideoCaps = {hdr: boolean; hevc: boolean; maxHeight: number; audio?: string[]};

let header: string | undefined;
let audio: string[] | undefined;

/** "hdr=1;hevc=0;h=2160;a=aac,ac3"; what the system didn't give is left out. */
export function formatVideoCaps(c: VideoCaps): string {
  const b = (v: boolean) => (v ? '1' : '0');
  const parts = [`hdr=${b(c.hdr)}`, `hevc=${b(c.hevc)}`];
  if (c.maxHeight > 0) {
    parts.push(`h=${Math.round(c.maxHeight)}`);
  }
  if (c.audio && c.audio.length > 0) {
    parts.push(`a=${c.audio.join(',')}`);
  }
  return parts.join(';');
}

/** The header value, undefined until detected (or when nothing to say). */
export function videoCapsHeader(): string | undefined {
  return header;
}

/** False only when the device listed its audio codecs and `codec` isn't one. */
export const playsAudio = (codec: string): boolean => !audio?.length || audio.includes(codec);

export function setVideoCaps(c: VideoCaps | undefined): void {
  header = c ? formatVideoCaps(c) : undefined;
  audio = c?.audio;
}
