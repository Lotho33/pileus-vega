// Library features the 2018 Samsung browser (about Chrome 56) lacks. Syntax
// is lowered by esbuild (scripts/build-tizen-web.mjs); these are the
// runtime objects and methods. Must be the first import of web/entry.tsx.
//
// core-js only for what Chrome 56 doesn't have (not the whole of "stable":
// it would be twice the size for nothing).
import 'core-js/actual/object/from-entries';
import 'core-js/actual/object/values';
import 'core-js/actual/object/entries';
import 'core-js/actual/array/flat';
import 'core-js/actual/array/flat-map';
import 'core-js/actual/array/includes';
import 'core-js/actual/array/find-last';
import 'core-js/actual/array/find-last-index';
import 'core-js/actual/array/at';
import 'core-js/actual/string/at';
import 'core-js/actual/string/replace-all';
import 'core-js/actual/string/pad-start';
import 'core-js/actual/string/pad-end';
import 'core-js/actual/string/trim-start';
import 'core-js/actual/string/trim-end';
import 'core-js/actual/string/match-all';
import 'core-js/actual/promise/all-settled';
import 'core-js/actual/promise/any';
import 'core-js/actual/promise/finally';
import 'core-js/actual/global-this';
import 'core-js/actual/symbol/async-iterator';
import 'core-js/actual/structured-clone';
import 'core-js/actual/queue-microtask';
// The fetch patch too: without it an aborted request keeps waiting for the
// network timeout (server discovery probes hundreds of silent addresses).
import 'abortcontroller-polyfill/dist/polyfill-patch-fetch';
import {LightResizeObserver} from './resize-observer';

const g = globalThis as any;
// core/perf's frame monitor: requestAnimationFrame here (display-paced in a
// browser; on Vega it isn't, hence its timer loop).
g.__pileusRafFrames = true;
if (!g.ResizeObserver) {
  g.ResizeObserver = LightResizeObserver;
}
// The app's own UTF-8 TextDecoder for protobuf: the browser has one, but the
// Vega polyfill module is harmless and keeps both builds on the same path.
import '../src/core/polyfills';
