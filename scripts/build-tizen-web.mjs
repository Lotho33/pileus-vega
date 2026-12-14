// Builds the Samsung Tizen web app (2018-2020 TVs, Tizen 4.0-5.5) from the
// same React Native sources as the Vega app, through react-native-web.
//
//   node scripts/build-tizen-web.mjs            → build/tizen-web/ (app files)
//   node scripts/build-tizen-web.mjs --watch    → rebuild on change
//
// Packaging and install are in scripts/tizen-web.sh (Tizen CLI, distrobox).
//
// Why esbuild and not Metro/webpack: one dependency, seconds per build, and
// it lowers modern syntax for an old engine by itself. The target is the
// browser of a 2018 Samsung (Tizen 4.0, about Chrome 56: no object spread,
// no ?. / ??, no WebAssembly, no flex `gap`); see tizen/probe/ for how that
// was measured. Missing *library* features (Object.fromEntries,
// AbortController, ResizeObserver…) come from web/polyfills.ts.
//
// The Vega-only modules are swapped for web versions in web/shims/; the
// app's code stays the same for both platforms.

import * as esbuild from 'esbuild';
import {cpSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'build', 'tizen-web');
const watch = process.argv.includes('--watch');
const dev = process.argv.includes('--dev');
// Production React, but readable function names for CPU profiles.
const profile = process.argv.includes('--profile');

const shim = f => join(root, 'web', 'shims', f);
const alias = {
  'react-native': shim('react-native.tsx'),
  '@amazon-devices/react-native-kepler': shim('kepler.tsx'),
  '@amazon-devices/react-native-async-storage__async-storage': shim('async-storage.ts'),
  '@amazon-devices/react-native-svg': shim('svg.tsx'),
  '@amazon-devices/react-native-w3cmedia': shim('w3cmedia.tsx'),
  '@amazon-devices/kepler-media-controls': shim('media-controls.ts'),
  '@amazon-devices/keplerscript-netmgr-lib': shim('netmgr.ts'),
};

if (profile) {
  // React's profiling build (per-component render times) + web/render-stats.ts.
  alias['react-dom/client'] = 'react-dom/profiling';
}

rmSync(out, {recursive: true, force: true});
mkdirSync(out, {recursive: true});

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const options = {
  entryPoints: [join(root, 'web', 'entry.tsx')],
  bundle: true,
  outfile: join(out, 'app.js'),
  format: 'iife',
  target: [process.env.TIZEN_WEB_TARGET || 'chrome56'],
  platform: 'browser',
  minifyWhitespace: !dev && !profile,
  minifySyntax: !dev,
  minifyIdentifiers: !dev && !profile,
  keepNames: profile,
  sourcemap: dev ? 'inline' : false,
  jsx: 'automatic',
  // react-native-web ships both; the "browser" field picks its ESM build.
  mainFields: ['browser', 'module', 'main'],
  resolveExtensions: ['.web.tsx', '.web.ts', '.tsx', '.ts', '.web.js', '.js', '.jsx', '.json'],
  alias,
  loader: {'.png': 'file', '.jpg': 'file', '.ttf': 'file'},
  assetNames: 'assets/[name]-[hash]',
  define: {
    'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production'),
    __DEV__: String(dev),
    'global': 'globalThis',
    PILEUS_WEB_VERSION: JSON.stringify(pkg.version),
  },
  logLevel: 'info',
  logOverride: {
    // Shaka's compiled bundle and some deps use regex features the target
    // lacks; they're never on a path the old engine runs, or are guarded.
    'unsupported-regexp': 'silent',
  },
};

// The page: index.html + fonts (DM Sans, as on Vega), next to app.js.
const html = readFileSync(join(root, 'web', 'index.html'), 'utf8');
if (profile) {
  cpSync(join(root, 'web', 'render-stats.js'), join(out, 'render-stats.js'));
}
writeFileSync(
  join(out, 'index.html'),
  profile ? html.replace('<script src="app.js">', '<script src="render-stats.js"></script>\n<script src="app.js">') : html,
);
// web/fonts: assets/fonts with the glyf OVERLAP_SIMPLE flag (0x40) cleared.
// Chrome 56's font sanitizer rejects every glyph that has it ("OTS parsing
// error: glyf: Failed to parse glyph 0"), so the TV never loaded DM Sans and
// drew everything in its system font. Regenerate after changing the fonts:
// fontTools, for each glyph with contours: flags = [f & ~0x40 for f in flags].
cpSync(join(root, 'web', 'fonts'), join(out, 'fonts'), {recursive: true});
cpSync(join(root, 'tizen', 'app'), out, {recursive: true});
// The package version follows package.json.
const cfgPath = join(out, 'config.xml');
writeFileSync(
  cfgPath,
  readFileSync(cfgPath, 'utf8').replace(/(<widget[^>]*\sversion=")[^"]*"/, `$1${pkg.version}"`),
);

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log('watching…');
} else {
  await esbuild.build(options);
}
