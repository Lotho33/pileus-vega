// The song queue of the player: in which order the songs of an album (or of a
// folder) follow one another, «Casuale» mixing the ones still to come, and
// «Ripeti» (no / queue / track) deciding what happens at the end of it. Pure
// logic: PlayerScreen only wires it up, and podcasts keep their own single
// episode.

/** «Ripeti»: no, the whole queue again, or the same song again. */
export type RepeatMode = 'off' | 'queue' | 'track';

/** What the «Ripeti» button cycles through, in order. */
export const REPEAT_MODES: RepeatMode[] = ['off', 'queue', 'track'];

/** The button's label, the mode included. */
export const REPEAT_LABELS: Record<RepeatMode, string> = {
  off: 'Ripeti: no',
  queue: 'Ripeti: coda',
  track: 'Ripeti: brano',
};

/** The mode after this one. */
export function nextRepeat(mode: RepeatMode): RepeatMode {
  const at = REPEAT_MODES.indexOf(mode);
  return REPEAT_MODES[(at + 1) % REPEAT_MODES.length];
}

/**
 * The songs in play order, as indices into the queue: the ones already played
 * and the current one keep their place (it is the one playing), the ones still
 * to come are mixed — Fisher-Yates over `rand`, so a test can pin it down.
 * Without «Casuale» the order is the queue's own.
 */
export function queueOrder(
  count: number,
  current: number,
  shuffle: boolean,
  rand: () => number = Math.random,
): number[] {
  const order = Array.from({length: Math.max(0, count)}, (_, i) => i);
  if (!shuffle || current < 0 || current >= order.length) {
    return order;
  }
  const rest = order.slice(current + 1);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return order.slice(0, current + 1).concat(rest);
}

/**
 * Where the queue goes from `current`: the song after it (+1) or before it
 * (-1), following `order`. null when there is nothing there — with
 * «Ripeti: coda» the queue loops instead, and a queue of one song has nowhere
 * to loop to.
 */
export function queueStep(order: number[], current: number, delta: number, repeat: RepeatMode): number | null {
  const at = order.indexOf(current);
  if (at < 0) {
    return null;
  }
  const next = at + delta;
  if (next >= 0 && next < order.length) {
    return order[next];
  }
  return repeat === 'queue' && order.length > 1 ? order[(next + order.length) % order.length] : null;
}
