// Fire TV turns a format down on the bitrate alone: 1080p H.264 declared at
// 20.6 Mbit/s is "not supported", the same at 10 is. An HLS BANDWIDTH is a
// peak (often a ceiling the server never reaches), and with a single variant
// that "no" means the film doesn't start at all (Shaka 4032). So a refusal is
// asked again at a plain bitrate: what is left then is the format itself.
const PLAIN_BITRATE = 10_000_000;

interface DecodingInfo {
  supported: boolean;
}
interface MediaCapabilitiesLike {
  decodingInfo(config: any): Promise<DecodingInfo>;
}

export function ignoreBitrateRefusals(mc: MediaCapabilitiesLike | undefined): void {
  if (!mc?.decodingInfo) {
    return;
  }
  const ask = mc.decodingInfo.bind(mc);
  mc.decodingInfo = async config => {
    const info = await ask(config);
    if (info?.supported || !(config?.video?.bitrate > PLAIN_BITRATE)) {
      return info;
    }
    return ask({...config, video: {...config.video, bitrate: PLAIN_BITRATE}});
  };
}
