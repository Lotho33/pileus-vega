import React, {forwardRef, useEffect, useRef, useState} from 'react';
import {Pressable, View} from 'react-native';
import {Text} from '../components/Text';
import {FocusButton} from '../components/FocusButton';
import {OnScreenKeyboard} from '../components/OnScreenKeyboard';
import {Icon} from '../components/Icon';
import {AuthFrame, FieldLabel, TextLink} from '../components/Screen';
import {TextField} from '../components/TextField';
import {discoverServers, FoundServer} from '../core/discovery';
import {focusSoon} from '../core/focus';
import {parseServerAddressInput} from '../core/serverAddress';
import {errorText, useAuth} from '../state/auth';
import {colors, px, scaledStyles} from '../theme';
import {Spinner} from '../components/Spinner';

export function ConnectScreen() {
  const {connect, session} = useAuth();
  const [input, setInput] = useState(session.serverInput);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [found, setFound] = useState<FoundServer[]>([]);
  const [scanning, setScanning] = useState(true);
  // "Riprova scansione automatica" runs the discovery again.
  const [scan, setScan] = useState(0);
  const firstFound = useRef<View>(null);
  // Typing comes first: a server found later doesn't take focus from the keyboard.
  const typed = useRef(false);

  useEffect(() => {
    let cancelled = false;
    // A new sweep starts from nothing: the servers of the previous one may be
    // off the network, and keeping them hid the spinner and «Server non
    // trovato automaticamente» for the whole scan.
    setFound([]);
    setScanning(true);
    const last = parseServerAddressInput(session.serverInput);
    discoverServers({
      lastHost: !last.remote && last.host ? last.host : null,
      isCancelled: () => cancelled,
      onFound: s => setFound(list => (list.some(f => f.host === s.host) ? list : [...list, s])),
    }).finally(() => !cancelled && setScanning(false));
    return () => {
      cancelled = true;
    };
  }, [session.serverInput, scan]);

  const hasFound = found.length > 0;
  useEffect(() => {
    if (hasFound && !typed.current) {
      return focusSoon(() => firstFound.current);
    }
  }, [hasFound]);

  const submit = async (value = input) => {
    if (!value.trim() || busy) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      await connect(value);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  // server_discovery_screen.dart's card: what the scan found (or that it
  // found nothing), "Indirizzo server" with its hint, the keyboard,
  // "Connetti", and "Riprova scansione automatica" as a link.
  return (
    <AuthFrame subtitle="Connessione a Mycelium">
      {found.length ? (
        <View style={styles.servers}>
          {found.slice(0, MAX_SHOWN).map((s, i) => (
            <ServerRow
              key={s.host}
              ref={i === 0 ? firstFound : undefined}
              server={s}
              disabled={busy}
              onPress={() => {
                setInput(s.host);
                submit(s.host);
              }}
            />
          ))}
        </View>
      ) : scanning ? (
        <View style={styles.scan}>
          <Spinner />
          <Text style={styles.scanText}>Ricerca server Mycelium…</Text>
        </View>
      ) : (
        <View style={styles.scan}>
          <Icon name="wifiOff" size={px(40)} color="#FF9F43" />
          <Text style={styles.scanText}>Server non trovato automaticamente</Text>
        </View>
      )}
      <FieldLabel label="Indirizzo server" hint="IP in rete locale, o dominio / https:// da remoto" />
      <TextField inCard value={input} placeholder="192.168.1.10 o https://dominio" />
      <OnScreenKeyboard
        value={input}
        onChange={v => {
          typed.current = true;
          setInput(v);
        }}
        layout="host"
        onSubmit={() => submit()}
        maxLength={253}
        width={px(400)}
        keyHeight={px(46)}
        takeFocus
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <FocusButton label="Connetti" primary busy={busy} onPress={() => submit()} />
      <TextLink label="Riprova scansione automatica" onPress={() => setScan(n => n + 1)} />
    </AuthFrame>
  );
}

const MAX_SHOWN = 3;

/**
 * One server the scan found: a fixed-height row, name and version on top,
 * the address under it on one line ("…" when long). As a button with all of
 * it in one label the address wrapped, and with two or three servers the
 * rows ran into each other.
 */
const ServerRow = forwardRef<View, {server: FoundServer; disabled: boolean; onPress: () => void}>(function ServerRow(
  {server, disabled, onPress},
  ref,
) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      ref={ref}
      accessibilityLabel={`Mycelium ${server.host}`}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={() => !disabled && onPress()}
      style={[styles.server, focused && styles.serverFocused]}>
      <Icon name="lan" size={px(30)} color={focused ? colors.textHigh : colors.primary} />
      <View style={styles.serverText}>
        <Text style={styles.serverName} numberOfLines={1}>
          Mycelium{server.version ? `  ·  v${server.version}` : ''}
        </Text>
        <Text style={[styles.serverHost, focused && styles.serverHostOn]} numberOfLines={1} ellipsizeMode="middle">
          {server.host}
        </Text>
      </View>
      <Icon name="chevronRight" size={px(28)} color={focused ? colors.textHigh : colors.textLow} />
    </Pressable>
  );
});

const styles = scaledStyles({
  server: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    height: 66,
    paddingHorizontal: 20,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: colors.border,
    backgroundColor: colors.surface2,
  },
  serverFocused: {borderColor: colors.primary, backgroundColor: 'rgba(124,106,247,0.22)'},
  serverText: {flex: 1, minWidth: 0},
  serverName: {color: colors.textHigh, fontSize: 20, fontWeight: '600'},
  serverHost: {color: colors.textMid, fontSize: 18},
  serverHostOn: {color: colors.textHigh},
  servers: {gap: 8},
  scan: {alignItems: 'center', gap: 12},
  scanText: {color: 'rgba(255,255,255,0.7)', fontSize: 20, textAlign: 'center'},
  error: {color: colors.error, fontSize: 20, textAlign: 'center'},
});
