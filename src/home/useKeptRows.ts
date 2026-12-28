// The rows either side of the one on screen, built while nothing moves and
// kept: ↑/↓ then only shows one. Building a row is ~100 views, its covers and
// their first drawing: 200-300 ms of a 2018 Samsung's ↑/↓. Web build only, for
// now: on Vega it hasn't been measured.
import {startTransition, useEffect, useState} from 'react';
import {Platform} from 'react-native';

export const keepsRows = () => Platform.OS === 'web';
/** At rest for this long before a row is built ahead, and between two. */
const REST_MS = 500;
const NEXT_MS = 250;
/** In the order they're wanted: ↓ first. */
const AROUND = [1, -1];

/**
 * Ids of the rows to have mounted besides the active one. `can`: the row has
 * cards to build. `resting`: false while keys are at work or a panel is up:
 * nothing new is built, what there is stays.
 */
export function useKeptRows(ids: string[], active: number, can: (id: string) => boolean, resting: boolean): string[] {
  const [kept, setKept] = useState<string[]>([]);
  const activeId = ids[active];
  const near = keepsRows() ? AROUND.map(d => ids[active + d]).filter(id => id !== undefined && can(id)) : [];
  // Left behind: the active one stays (↑ after ↓), the far ones go.
  const live = kept.filter(id => id === activeId || near.includes(id));
  const next = near.find(id => !live.includes(id));
  useEffect(() => {
    if (!resting || (next === undefined && live.includes(activeId) && live.length === kept.length)) {
      return;
    }
    const t = setTimeout(
      () =>
        // Interruptible: a key pressed meanwhile goes first.
        startTransition(() =>
          setKept([...live.filter(id => id !== activeId), activeId, ...(next === undefined ? [] : [next])]),
        ),
      live.includes(activeId) ? NEXT_MS : REST_MS,
    );
    return () => clearTimeout(t);
    // The ids say it all; `live` and `near` are new arrays on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, next, live.join(' '), kept.length, resting]);
  // The one just left stays through the switch itself: nothing is taken down
  // on the way.
  return keepsRows() ? kept.filter(id => ids.includes(id)) : [];
}
