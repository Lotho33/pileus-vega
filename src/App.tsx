import React, {useState} from 'react';
import {useTVEventHandler} from '@amazon-devices/react-native-kepler';
import * as perf from './core/perf';
import {loadDevicePrefs} from './core/devicePrefs';
import {AuthProvider, useAuth} from './state/auth';
import {ConnectScreen} from './screens/ConnectScreen';
import {HomeScreen} from './screens/HomeScreen';
import {PairingScreen} from './screens/PairingScreen';
import {ProfilesScreen} from './screens/ProfilesScreen';
import {BootSplash} from './screens/BootSplash';
import {ErrorBoundary, GlobalErrorPanel} from './components/ErrorBoundary';
import {RemoteAccessHost} from './components/RemoteAccessDialog';

function Root() {
  const {phase} = useAuth();
  // Any key keeps the frame monitor (fluidity, core/perf) running.
  useTVEventHandler(() => perf.activity());
  // The start-up screen, as the Android TV app's: until the app knows where
  // to go and the logo has come in.
  const [splash, setSplash] = useState(true);
  if (splash) {
    return <BootSplash ready={phase !== 'booting'} onDone={() => setSplash(false)} />;
  }
  switch (phase) {
    case 'booting':
      return <BootSplash ready={false} onDone={() => {}} />;
    case 'connect':
      return <ConnectScreen />;
    case 'pairing':
      return <PairingScreen />;
    case 'profiles':
      return <ProfilesScreen />;
    case 'home':
      return <HomeScreen />;
  }
}

// The last net: a screen without its own boundary that fails to draw starts
// over (a new key) instead of closing the app.
function SafeRoot() {
  const [generation, setGeneration] = useState(0);
  return (
    <ErrorBoundary key={generation} name="app" onReset={() => setGeneration(g => g + 1)}>
      <Root />
    </ErrorBoundary>
  );
}

// "Hardware modesto" is a device setting: read before the home draws.
loadDevicePrefs().catch(() => {});

export const App = () => (
  <AuthProvider>
    <SafeRoot />
    {/* A phone on another profile asking for the remote: above every screen. */}
    <RemoteAccessHost />
    <GlobalErrorPanel />
  </AuthProvider>
);
