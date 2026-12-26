import React, {useCallback, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {useTVEventHandler} from '@amazon-devices/react-native-kepler';
import * as perf from './core/perf';
import {loadDevicePrefs} from './core/devicePrefs';
import {loadScreenInset, useScreenInset} from './core/screenInset';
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
  // Any key keeps the frame monitor (fluidity, core/perf) running. Registered
  // once: kepler re-subscribes the native listener whenever the handler's
  // identity changes (as in PlayerScreen).
  useTVEventHandler(useCallback(() => perf.activity(), []));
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
export function SafeRoot() {
  const [generation, setGeneration] = useState(0);
  // Reset consecutivi: un errore che una schermata produce a ogni disegno
  // (una risposta live che il layout non aspettava, 12/2026) rimandando
  // l'utente sullo stesso pannello non lascia nessuna uscita — dopo il secondo
  // tentativo la via d'uscita è la schermata del server, non un altro rimount
  // della stessa fase.
  const resets = useRef(0);
  const {changeServer} = useAuth();
  return (
    <ErrorBoundary
      key={generation}
      name="app"
      onReset={() => {
        resets.current += 1;
        if (resets.current <= 2) {
          setGeneration(g => g + 1);
          return;
        }
        resets.current = 0;
        // Rimounta solo quando la fase è già cambiata: prima la schermata che
        // ha appena fallito si disegnerebbe di nuovo (e fallirebbe di nuovo).
        changeServer().then(() => setGeneration(g => g + 1));
      }}>
      <Root />
    </ErrorBoundary>
  );
}

// "Hardware modesto" is a device setting: read before the home draws.
loadDevicePrefs().catch(() => {});
loadScreenInset().catch(() => {});

/**
 * "Margine schermo" (core/screenInset): the whole app drawn smaller and
 * centred, so a TV that crops its edges doesn't cut the interface. A scale
 * of this one view — the layout inside never changes — and none at all at
 * 0%. Always the same two views, so changing it never remounts the app.
 */
function InsetRoot({children}: {children: React.ReactNode}) {
  const pct = useScreenInset();
  return (
    <View style={styles.frame}>
      <View style={[styles.fill, pct ? {transform: [{scale: 1 - (2 * pct) / 100}]} : null]}>{children}</View>
    </View>
  );
}

export const App = () => (
  <InsetRoot>
    <AuthProvider>
      <SafeRoot />
      {/* A phone on another profile asking for the remote: above every screen. */}
      <RemoteAccessHost />
      <GlobalErrorPanel />
    </AuthProvider>
  </InsetRoot>
);

const styles = StyleSheet.create({
  frame: {flex: 1, backgroundColor: '#000', overflow: 'hidden'},
  fill: {flex: 1},
});
