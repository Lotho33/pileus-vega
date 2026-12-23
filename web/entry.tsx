// Entry of the Samsung Tizen web build (scripts/build-tizen-web.mjs). The
// Vega app's index.js, plus what a browser on a TV needs first: polyfills,
// D-pad navigation (web/spatial.ts), the remote's keys.
import './polyfills';
import {AppRegistry} from 'react-native';
import {App} from '../src/App';
import {installGlobalErrorHandler} from '../src/components/ErrorBoundary';
import {installRemoteKeys} from './remote';
import {installSpatialNavigation} from './spatial';
import {initVideoCaps} from '../src/core/videoCaps';

(globalThis as any).__pileusStart = (globalThis as any).__pileusStart ?? Date.now();

installRemoteKeys();
installSpatialNavigation();
installGlobalErrorHandler();
// What this device can play (x-client-caps), detected once in the background:
// requests before it's done go without it (plugins use their own settings).
initVideoCaps();
AppRegistry.registerComponent('pileus', () => App);
AppRegistry.runApplication('pileus', {rootTag: document.getElementById('root')});
