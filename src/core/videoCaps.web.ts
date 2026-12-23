// What this TV (Tizen) or browser can play (x-client-caps,
// videoCapsHeader.ts). On a Samsung TV Samsung's webapis say whether the
// panel is HDR and UHD; AVPlay decodes HEVC on every Tizen TV this build
// runs on (2018+). A desktop browser: what its screen and MediaSource say.
import {setVideoCaps} from './videoCapsHeader';

const HEVC_MAIN10 = 'video/mp4; codecs="hvc1.2.4.L153.B0"';

function tizen(w: any): {hdr: boolean; hevc: boolean; maxHeight: number} | undefined {
  const api = w?.webapis;
  if (!api?.productinfo && !api?.avinfo) {
    return undefined;
  }
  let hdr = false;
  let uhd = false;
  try {
    hdr = !!api.avinfo?.isHdrTvSupport?.();
  } catch {}
  try {
    uhd = !!api.productinfo?.isUdPanelSupported?.();
  } catch {}
  return {hdr, hevc: true, maxHeight: uhd ? 2160 : 1080};
}

function browser(w: any): {hdr: boolean; hevc: boolean; maxHeight: number} | undefined {
  if (!w?.screen) {
    return undefined;
  }
  let hdr = false;
  try {
    hdr = !!w.matchMedia?.('(dynamic-range: high)')?.matches;
  } catch {}
  let hevc = false;
  try {
    hevc = !!w.MediaSource?.isTypeSupported?.(HEVC_MAIN10);
  } catch {}
  const ratio = Number(w.devicePixelRatio) || 1;
  const h = Math.round(Math.min(w.screen.width, w.screen.height) * ratio);
  return {hdr, hevc, maxHeight: h > 0 ? h : 1080};
}

export async function initVideoCaps(): Promise<void> {
  const w = typeof window !== 'undefined' ? (window as any) : undefined;
  try {
    setVideoCaps(tizen(w) ?? browser(w));
  } catch {
    setVideoCaps(undefined);
  }
}
