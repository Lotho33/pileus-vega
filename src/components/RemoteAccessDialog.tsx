// A phone on another profile asks to drive this TV (core/remote.ts): shown
// over whatever is on screen — the player included, which keeps playing —
// with Rifiuta focused. Consenti / Rifiuta answer; Back is Rifiuta; after
// 60 s it closes by itself without an answer (the phone's request expires).
// Mounted once at the app's root (App.tsx), above every screen.

import React, {useEffect, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {TVFocusGuideView, useKeplerBackHandler} from '@amazon-devices/react-native-kepler';
import {Text} from './Text';
import {FocusButton} from './FocusButton';
import {PopIn, Presence, usePresenceLeaving} from './Motion';
import {focusSoon} from '../core/focus';
import {
  answerRemoteAccess,
  onRemoteAccessAsks,
  REMOTE_ACCESS_TIMEOUT_MS,
  RemoteAccessAsk,
  remoteAccessMessage,
} from '../core/remote';
import {colors, font, scaledStyles, space} from '../theme';

export function RemoteAccessHost() {
  const [asks, setAsks] = useState<RemoteAccessAsk[]>([]);
  useEffect(() => onRemoteAccessAsks(setAsks), []);
  const ask = asks[0];
  // A new key per request, not per phone: its own timer and first focus. The
  // same phone asking again while the last dialog fades out (Presence keeps it
  // mounted for POPUP_OUT_MS) must not reuse that one, which already answered.
  return <Presence feature="dialogs">{ask ? <RemoteAccessDialog key={ask.id} ask={ask} /> : null}</Presence>;
}

export function RemoteAccessDialog({
  ask,
  timeoutMs = REMOTE_ACCESS_TIMEOUT_MS,
}: {
  ask: RemoteAccessAsk;
  timeoutMs?: number;
}) {
  const refuse = useRef<View>(null);
  const done = useRef(false);
  const answer = (allow?: boolean) => {
    if (done.current) {
      return;
    }
    done.current = true;
    answerRemoteAccess(ask, allow);
  };
  const answerRef = useRef(answer);
  answerRef.current = answer;

  useEffect(() => focusSoon(() => refuse.current), []);
  useEffect(() => {
    const t = setTimeout(() => answerRef.current(undefined), timeoutMs);
    return () => clearTimeout(t);
  }, [timeoutMs]);
  // Fading out after it closed (Presence): Back is for what's under it. The
  // traps go with it (like PluginNav's !inert): the refocus lands inside the
  // fade, and with the traps still on it cannot leave the popup — it is
  // stranded on the node the unmount at POPUP_OUT_MS takes away.
  const leaving = usePresenceLeaving();
  const leavingRef = useRef(false);
  leavingRef.current = leaving;
  const keplerBack = useKeplerBackHandler();
  useEffect(() => {
    const sub = keplerBack.addEventListener('hardwareBackPress', () => {
      if (leavingRef.current) {
        return false;
      }
      answerRef.current(false);
      return true;
    });
    return () => sub.remove();
  }, [keplerBack]);

  return (
    <PopIn style={styles.scrim}>
      <TVFocusGuideView
        style={styles.card}
        trapFocusLeft={!leaving}
        trapFocusRight={!leaving}
        trapFocusUp={!leaving}
        trapFocusDown={!leaving}>
        <Text style={styles.title}>Telecomando</Text>
        <Text style={styles.message}>{remoteAccessMessage(ask.fromLabel, ask.fromProfileName)}</Text>
        <View style={styles.actions}>
          <FocusButton label="Consenti" primary onPress={() => answer(true)} />
          <FocusButton ref={refuse} label="Rifiuta" onPress={() => answer(false)} hasTVPreferredFocus />
        </View>
      </TVFocusGuideView>
    </PopIn>
  );
}

const styles = scaledStyles({
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.54)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    width: 760,
    padding: space.l,
    borderRadius: 24,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  title: {color: colors.textHigh, fontSize: font.title * 0.8, fontWeight: '700'},
  message: {color: colors.textMid, fontSize: font.body, marginTop: space.s, lineHeight: font.body * 1.4},
  actions: {flexDirection: 'row', justifyContent: 'flex-end', gap: space.m, marginTop: space.l},
});
