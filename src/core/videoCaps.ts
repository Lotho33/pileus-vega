// What this Vega device can play (x-client-caps, videoCapsHeader.ts).
// Asked of the platform's MediaCapabilities: a hardware HEVC Main10 decoder
// for a 4K stream, and whether it takes HDR10 (PQ) — Vega devices output HDR
// only to a TV that accepts it. The web/Tizen build has its own answer
// (videoCaps.web.ts).
import type {MediaDecodingConfiguration} from '@amazon-devices/react-native-w3cmedia';
import {setVideoCaps} from './videoCapsHeader';

const HEVC_MAIN10 = 'video/mp4; codecs="hvc1.2.4.L153.B0"';

// Loaded on use, not at import: the native media module isn't there in tests.
type DecodingInfo = (c: MediaDecodingConfiguration) => Promise<{supported: boolean}>;
let decodingInfo: DecodingInfo | undefined;

async function supported(config: MediaDecodingConfiguration): Promise<boolean> {
  try {
    decodingInfo ??= require('@amazon-devices/react-native-w3cmedia').decodingInfo as DecodingInfo;
    const info = await decodingInfo(config);
    return !!info?.supported;
  } catch {
    return false;
  }
}

function video(height: number, hdr: boolean): MediaDecodingConfiguration {
  const v: Record<string, unknown> = {
    contentType: HEVC_MAIN10,
    width: height === 2160 ? 3840 : 1920,
    height,
    bitrate: height === 2160 ? 40_000_000 : 10_000_000,
    framerate: 24,
  };
  if (hdr) {
    v.transferFunction = 'pq';
    v.colorGamut = 'rec2020';
    v.hdrMetadataType = 'smpteSt2086';
  }
  return {type: 'media-source', video: v} as unknown as MediaDecodingConfiguration;
}

// Audio codecs the player takes in a stream (MSE): a media server converts
// the others. AC-3 was the one Shaka refused (error 4032) on a Fire TV.
const AUDIO: Array<[string, string]> = [
  ['aac', 'audio/mp4; codecs="mp4a.40.2"'],
  ['ac3', 'audio/mp4; codecs="ac-3"'],
  ['eac3', 'audio/mp4; codecs="ec-3"'],
  ['mp3', 'audio/mpeg'],
];

function audioCodecs(): string[] | undefined {
  try {
    const MS = require('@amazon-devices/react-native-w3cmedia').MediaSource;
    const out = AUDIO.filter(([, mime]) => {
      try {
        return !!MS?.isTypeSupported?.(mime);
      } catch {
        return false;
      }
    }).map(([name]) => name);
    return out.length > 0 ? out : undefined;
  } catch {
    return undefined;
  }
}

/** Best effort and bounded: on any failure nothing is sent. */
export async function initVideoCaps(): Promise<void> {
  try {
    const detect = (async () => {
      const hevc4k = await supported(video(2160, false));
      const hevc = hevc4k || (await supported(video(1080, false)));
      const hdr = hevc && (await supported(video(hevc4k ? 2160 : 1080, true)));
      return {hdr, hevc, maxHeight: hevc4k ? 2160 : 1080, audio: audioCodecs()};
    })();
    const timeout = new Promise<undefined>(r => setTimeout(() => r(undefined), 3000));
    setVideoCaps(await Promise.race([detect, timeout]));
  } catch {
    setVideoCaps(undefined);
  }
}
