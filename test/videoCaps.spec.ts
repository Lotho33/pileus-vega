import {formatVideoCaps, setVideoCaps, videoCapsHeader} from '../src/core/videoCapsHeader';
import {initVideoCaps} from '../src/core/videoCaps.web';

describe('x-client-caps', () => {
  afterEach(() => {
    setVideoCaps(undefined);
    delete (globalThis as any).window;
  });

  it('formats the header', () => {
    expect(formatVideoCaps({hdr: true, hevc: true, maxHeight: 2160})).toBe('hdr=1;hevc=1;h=2160');
    expect(formatVideoCaps({hdr: false, hevc: false, maxHeight: 0})).toBe('hdr=0;hevc=0');
  });

  it('Samsung TV: HDR and UHD panel from webapis, HEVC always', async () => {
    (globalThis as any).window = {
      webapis: {avinfo: {isHdrTvSupport: () => true}, productinfo: {isUdPanelSupported: () => true}},
    };
    await initVideoCaps();
    expect(videoCapsHeader()).toBe('hdr=1;hevc=1;h=2160;a=aac,ac3,eac3,mp3');
  });

  it('Full HD Samsung TV without HDR', async () => {
    (globalThis as any).window = {
      webapis: {avinfo: {isHdrTvSupport: () => false}, productinfo: {isUdPanelSupported: () => false}},
    };
    await initVideoCaps();
    expect(videoCapsHeader()).toBe('hdr=0;hevc=1;h=1080;a=aac,ac3,eac3,mp3');
  });

  it('desktop browser: screen and MediaSource', async () => {
    (globalThis as any).window = {
      screen: {width: 2560, height: 1440},
      devicePixelRatio: 1,
      matchMedia: () => ({matches: false}),
      MediaSource: {isTypeSupported: (t: string) => t.includes('mp4a')},
    };
    await initVideoCaps();
    expect(videoCapsHeader()).toBe('hdr=0;hevc=0;h=1440;a=aac');
  });
});
