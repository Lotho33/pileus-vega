// The TV side of the remote control (telecomando, RemotePlayerState in
// media.proto) — same as pileus-player's remote_receiver.dart. While the app
// is in the foreground inside a profile it long-polls mycelium for the
// commands a phone on the home network sends, and reports what it shows. The
// phone never talks to the TV directly.
//
// Vega has no way to press keys for the app (focus moves natively), so a
// phone gets the player commands and the search text here, not the arrows
// (navigation: false).

import {AppState, AppStateStatus} from 'react-native';
import {mycelium} from './api';
import {GrpcError, GrpcStatus} from './grpcWeb';
import {RemoteCommand, RemotePlay, RemotePlayerState} from '../gen/media';

/** What an open player exposes to the remote control. */
export interface RemotePlayerControl {
  state: () => Partial<RemotePlayerState>;
  handle: (c: RemoteCommand) => void;
}

/** A text field a phone can type into (the search). */
export type RemoteTextSink = (text: string) => void;

const POSITION_EVERY_MS = 5000;

let wanted = false; // inside a profile (HomeScreen mounted)
// Only a real 'background' stops it: at start-up Vega can report another
// state ('unknown'…) before the first change, which left the TV deaf.
const isActive = (s: AppStateStatus | null | undefined) => s !== 'background';
let active = isActive(AppState.currentState);
let running = false;
let generation = 0;
// The poll in flight: it stays open on the server for up to 35 s, so leaving
// the profile or going to the background has to cancel it (update()).
let pollCtl: AbortController | null = null;
let afterSeq = 0;
let player: RemotePlayerControl | null = null;
// Music goes on behind the other pages; a film on top of it is what the phone
// drives.
let background: RemotePlayerControl | null = null;
const driven = () => player ?? background;
// Search fields open, newest last: a phone types into the top one (the full
// search opened over the quick one, not the quick one under it).
let textSinks: RemoteTextSink[] = [];
const topText = (): RemoteTextSink | null => textSinks[textSinks.length - 1] ?? null;
let throttle: ReturnType<typeof setTimeout> | null = null;
let positionTick: ReturnType<typeof setInterval> | null = null;
// One report at a time: a report can take up to 8 s while the tick comes every
// 5 s, and nothing numbers the requests, so with two in flight mycelium keeps
// whichever answers last — the phone would be left with the older state. While
// one is open a flag only asks to send the newest state once it is over.
let reporting = false;
let reportAgain = false;

function state(): Partial<RemotePlayerState> {
  // The search is behind the player while one is open: no typing then.
  return {...(driven()?.state() ?? {}), textInput: !!topText() && !player};
}

function report() {
  if (!running) {
    return;
  }
  if (reporting) {
    reportAgain = true;
    return;
  }
  reporting = true;
  mycelium
    .reportRemoteState(state())
    .catch(() => {
      // Best effort: the next poll carries the state anyway.
    })
    .then(() => {
      const again = reportAgain && running;
      reporting = false;
      reportAgain = false;
      if (again) {
        report();
      }
    });
}

/** Something a phone shows changed: sent within ¼ s, several as one. */
export function remoteChanged() {
  if (!running || throttle) {
    return;
  }
  throttle = setTimeout(() => {
    throttle = null;
    report();
  }, 250);
}

let playHandler: ((p: RemotePlay) => void) | null = null;

/** Opens the player on what a phone sent ("Guarda su TV"); set by HomeScreen. */
export function setRemotePlayHandler(h: ((p: RemotePlay) => void) | null) {
  playHandler = h;
}

// ── Profiles: a phone on another profile asks first ──────────────────────
// (mycelium "Remote control" → "Profiles"). The TV shows "<telefono>
// (<profilo>) vuole usare il telecomando" (components/RemoteAccessDialog)
// and answers with AnswerRemoteAccess within 60 s; unanswered, the dialog
// closes by itself and the phone's request expires on the server.

/** A phone's request on screen. */
export interface RemoteAccessAsk {
  /** Never repeated, not even for the same phone asking again. */
  id: number;
  fromDeviceId: string;
  fromLabel: string;
  fromProfileName: string;
}

/** How long a request stays on screen: the server's own window. */
export const REMOTE_ACCESS_TIMEOUT_MS = 60000;

let asks: RemoteAccessAsk[] = [];
let askIds = 0;
const askListeners = new Set<(a: RemoteAccessAsk[]) => void>();

function setAsks(next: RemoteAccessAsk[]) {
  asks = next;
  askListeners.forEach(l => l(asks));
}

/** The requests waiting for an answer, oldest first (one shown at a time). */
export function onRemoteAccessAsks(l: (a: RemoteAccessAsk[]) => void): () => void {
  askListeners.add(l);
  l(asks);
  return () => askListeners.delete(l);
}

/** A request is on screen: the player leaves the remote's keys to it. */
export function remoteAccessAsking(): boolean {
  return asks.length > 0;
}

/**
 * Outside a profile the dialog is above a screen with no remote to give:
 * drop what waits, unanswered (the server lets the request expire).
 */
export function clearRemoteAccess() {
  setAsks([]);
}

/**
 * Takes `ask` off the screen; `allow` undefined = no answer (it timed out).
 */
export async function answerRemoteAccess(ask: RemoteAccessAsk, allow?: boolean) {
  setAsks(asks.filter(a => a !== ask));
  if (allow === undefined) {
    return;
  }
  try {
    await mycelium.answerRemoteAccess(ask.fromDeviceId, allow);
  } catch {
    // Too late (FAILED_PRECONDITION) or offline: the request expires on the
    // server by itself.
  }
}

/** "<label> (<profile>) vuole usare il telecomando". */
export function remoteAccessMessage(label: string, profile: string): string {
  const who = label.trim() || 'Un telefono';
  const p = profile.trim();
  return p ? `${who} (${p}) vuole usare il telecomando` : `${who} vuole usare il telecomando`;
}

/** Carries out one command from the poll (exported for the tests). */
export function applyRemoteCommand(c: RemoteCommand) {
  if (c.accessRequest) {
    // One per phone: a repeated request replaces nothing.
    if (c.fromDeviceId && !asks.some(a => a.fromDeviceId === c.fromDeviceId)) {
      setAsks([
        ...asks,
        {
          id: ++askIds,
          fromDeviceId: c.fromDeviceId,
          fromLabel: c.fromLabel,
          fromProfileName: c.accessRequest.fromProfileName,
        },
      ]);
    }
    return;
  }
  if (c.play) {
    playHandler?.(c.play);
    return;
  }
  if (c.text !== undefined) {
    if (!player) {
      topText()?.(c.text);
    }
    return;
  }
  driven()?.handle(c);
  remoteChanged();
}

async function loop(gen: number) {
  let backoff = 1000;
  while (running && gen === generation) {
    const ctl = new AbortController();
    pollCtl = ctl;
    try {
      const r = await mycelium.pollRemote(
        {
          afterSeq,
          state: state() as RemotePlayerState,
          platform: 'vega',
          navigation: false,
        },
        ctl.signal,
      );
      if (gen !== generation) {
        return;
      }
      backoff = 1000;
      // A restarted server counts from 1 again.
      if (r.seq < afterSeq) {
        afterSeq = 0;
      }
      for (const c of r.commands) {
        if (c.seq > afterSeq) {
          afterSeq = c.seq;
        }
        applyRemoteCommand(c);
      }
    } catch (e) {
      if (gen !== generation) {
        return;
      }
      // A mycelium without the remote control (older than 2.0.9): ask again
      // much later, not every half minute.
      if (e instanceof GrpcError && e.code === GrpcStatus.UNIMPLEMENTED) {
        await new Promise(res => setTimeout(res, 5 * 60000));
        continue;
      }
      console.log(`pileus: remote poll failed: ${String(e)}`);
      await new Promise(res => setTimeout(res, backoff));
      backoff = Math.min(backoff * 2, 30000);
    } finally {
      if (pollCtl === ctl) {
        pollCtl = null;
      }
    }
  }
}

function update() {
  const should = wanted && active;
  if (should && !running) {
    running = true;
    loop(++generation);
  } else if (!should && running) {
    running = false;
    generation++;
    // Cancel the poll still waiting on the server: left open it holds a
    // connection until its deadline and every background → foreground cycle
    // stacks another one on it.
    pollCtl?.abort();
  }
}

AppState.addEventListener('change', (s: AppStateStatus) => {
  active = isActive(s);
  console.log(`pileus: remote app state ${s}`);
  update();
});

/** Inside a profile: listen for a phone (HomeScreen mount/unmount). */
export function setRemoteEnabled(on: boolean) {
  wanted = on;
  active = isActive(AppState.currentState);
  if (!on) {
    clearRemoteAccess();
  }
  console.log(`pileus: remote ${on ? 'on' : 'off'} (app ${AppState.currentState})`);
  update();
}

function tick() {
  if (positionTick) {
    clearInterval(positionTick);
  }
  positionTick = driven() ? setInterval(report, POSITION_EVERY_MS) : null;
}

export function attachRemotePlayer(c: RemotePlayerControl) {
  player = c;
  tick();
  remoteChanged();
}

export function detachRemotePlayer(c: RemotePlayerControl) {
  if (player !== c) {
    return;
  }
  player = null;
  tick();
  remoteChanged();
}

/** What plays without a page of its own (audio/controller.ts); null: nothing. */
export function attachRemoteAudio(c: RemotePlayerControl | null) {
  if (background !== c) {
    background = c;
    tick();
  }
}

export function attachRemoteText(s: RemoteTextSink) {
  textSinks = [...textSinks.filter(t => t !== s), s];
  remoteChanged();
}

export function detachRemoteText(s: RemoteTextSink) {
  if (!textSinks.includes(s)) {
    return;
  }
  textSinks = textSinks.filter(t => t !== s);
  remoteChanged();
}
