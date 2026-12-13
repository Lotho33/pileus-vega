// The web build runs on Samsung TVs from 2018 on. Up to the 2020 models
// (Tizen 4.0-5.5) the browser and the SoC are slow enough that every layer
// and animation shows: "Hardware modesto" starts on there. 2021+ (Tizen 6)
// and any desktop browser: off. Their user agent names Tizen's version but
// not Chrome's ("SMART-TV; LINUX; Tizen 4.0 … TV Safari"), so that's the
// version read.
export function detectLowEnd(): boolean {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const m = /Tizen (\d+)\.(\d+)/.exec(ua);
  return !!m && Number(m[1]) < 6;
}
