// Web build (Samsung Tizen, scripts/build-tizen-web.mjs): the browser has
// the real MSE, <video>, document and DOMParser, so none of the Vega
// polyfills in shakaSetup.ts — they replace those globals with Vega's
// native stand-ins. And the open-source Shaka from npm (same 4.16.13 line):
// Amazon's patched build in src/vendor/ is Vega-only and gitignored, so a
// fresh clone couldn't build for Samsung. Here Shaka is only the fallback
// for what the TV's own player (AVPlay) refuses.

let shaka: any = null;

export function loadShaka(): any {
  if (shaka) {
    return shaka;
  }
  const mod = require('shaka-player/dist/shaka-player.compiled.js');
  shaka = mod.default ?? mod;
  shaka.polyfill.installAll();
  return shaka;
}
