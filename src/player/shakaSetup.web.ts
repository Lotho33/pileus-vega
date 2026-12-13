// Web build (Samsung Tizen, scripts/build-tizen-web.mjs): the browser has
// the real MSE, <video>, document and DOMParser, so none of the Vega
// polyfills in shakaSetup.ts — they replace those globals with Vega's
// native stand-ins. Same Shaka build, same plain-fetch networking.

/* eslint-disable @typescript-eslint/no-var-requires */

let shaka: any = null;

export function loadShaka(): any {
  if (shaka) {
    return shaka;
  }
  const mod = require('../vendor/shaka/shaka-player.compiled.js');
  shaka = mod.default ?? mod;
  shaka.polyfill.installAll();
  return shaka;
}
