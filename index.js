// Start of the "Avvio → home" clock (core/perf, PluginHome).
globalThis.__pileusStart = Date.now();
import './src/core/polyfills';
import {AppRegistry, Dimensions, PixelRatio} from 'react-native';
import {App} from './src/App';
import {installGlobalErrorHandler} from './src/components/ErrorBoundary';
import {name as appName} from './app.json';
import {initVideoCaps} from './src/core/videoCaps';

const win = Dimensions.get('window');
console.log(`pileus: window ${win.width}x${win.height} ratio ${PixelRatio.get()} font ${PixelRatio.getFontScale()}`);

installGlobalErrorHandler();
// What this device can play (x-client-caps), detected once in the background:
// requests before it's done go without it (plugins use their own settings).
initVideoCaps();
AppRegistry.registerComponent(appName, () => App);
