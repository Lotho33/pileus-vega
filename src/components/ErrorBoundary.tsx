// What keeps an unexpected exception from closing the app.
//
// In a release build React Native treats an exception thrown while drawing a
// screen, or inside a timer or a key handler, as fatal: the whole app went
// away (a DaddyLive live answered with something the screens didn't expect,
// 12/2026) instead of saying the content can't be shown. Here:
//   - <ErrorBoundary> around each screen catches the drawing errors and shows
//     a panel with "Indietro" (and Back) instead of that screen;
//   - installGlobalErrorHandler() logs the others and shows the same panel
//     over the app (<GlobalErrorPanel>), leaving the app running.

import React, {Component, ReactNode, useEffect, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {TVFocusGuideView, useKeplerBackHandler} from '@amazon-devices/react-native-kepler';
import {Text} from './Text';
import {FocusButton} from './FocusButton';
import {focusSoon} from '../core/focus';
import {colors} from '../theme';

function describe(e: unknown): string {
  if (e instanceof Error) {
    return e.message || e.name;
  }
  return String(e ?? '');
}

export function ErrorPanel({message, onClose}: {message: string; onClose: () => void}) {
  const keplerBack = useKeplerBackHandler();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const sub = keplerBack.addEventListener('hardwareBackPress', () => {
      onCloseRef.current();
      return true;
    });
    return () => sub.remove();
  }, [keplerBack]);
  const btn = useRef<View>(null);
  useEffect(() => focusSoon(() => btn.current), []);
  return (
    <View style={styles.scrim}>
      <TVFocusGuideView style={styles.card} trapFocusLeft trapFocusRight trapFocusUp trapFocusDown>
        <Text style={styles.title}>Si è verificato un errore</Text>
        <Text style={styles.body}>Il contenuto non può essere mostrato. L'app continua a funzionare.</Text>
        {message ? (
          <Text style={styles.detail} numberOfLines={3}>
            {message}
          </Text>
        ) : null}
        <View style={styles.actions}>
          <FocusButton ref={btn} label="Indietro" primary hasTVPreferredFocus onPress={onClose} />
        </View>
      </TVFocusGuideView>
    </View>
  );
}

interface Props {
  /** Leaves the broken screen (closes the player, pops the details…). */
  onReset: () => void;
  /** For the log. */
  name: string;
  children: ReactNode;
}

export class ErrorBoundary extends Component<Props, {error: unknown}> {
  state: {error: unknown} = {error: null};

  static getDerivedStateFromError(error: unknown) {
    return {error};
  }

  componentDidCatch(error: unknown) {
    console.error(`pileus: ${this.props.name} crashed: ${describe(error)}`, (error as Error)?.stack ?? '');
  }

  private reset = () => {
    this.setState({error: null});
    this.props.onReset();
  };

  render() {
    if (this.state.error) {
      return <ErrorPanel message={describe(this.state.error)} onClose={this.reset} />;
    }
    return this.props.children;
  }
}

// ── Errors outside drawing (timers, key handlers, callbacks) ───────────────

type Listener = (message: string) => void;
let listener: Listener | null = null;
let pending: string | null = null;

/**
 * Called once at start-up (index.js). A fatal error is logged and shown, not
 * passed on to React Native's default handler, which would end the app.
 */
export function installGlobalErrorHandler() {
  const g = globalThis as any;
  const utils = g.ErrorUtils;
  if (!utils?.setGlobalHandler) {
    return;
  }
  const previous = utils.getGlobalHandler?.();
  utils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
    console.error(`pileus: uncaught${isFatal ? ' (fatal)' : ''}: ${describe(error)}`, (error as Error)?.stack ?? '');
    if (!isFatal) {
      previous?.(error, false);
      return;
    }
    const message = describe(error);
    if (listener) {
      listener(message);
    } else {
      pending = message;
    }
  });
}

/** The panel for an error caught by [installGlobalErrorHandler], over everything. */
export function GlobalErrorPanel() {
  const [message, setMessage] = useState<string | null>(pending);
  useEffect(() => {
    listener = setMessage;
    pending = null;
    return () => {
      listener = null;
    };
  }, []);
  if (message === null) {
    return null;
  }
  return <ErrorPanel message={message} onClose={() => setMessage(null)} />;
}

const styles = StyleSheet.create({
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.75)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    width: 720,
    padding: 40,
    borderRadius: 18,
    backgroundColor: '#0E0E1A',
    borderWidth: 1,
    borderColor: colors.border,
  },
  title: {color: colors.textHigh, fontSize: 32, fontWeight: '700'},
  body: {color: colors.textMid, fontSize: 22, marginTop: 12, lineHeight: 32},
  detail: {color: colors.textLow, fontSize: 18, marginTop: 12},
  actions: {flexDirection: 'row', marginTop: 28},
});
