import {useCallback, useEffect, useRef} from 'react';
import {useTVEventHandler} from '@amazon-devices/react-native-kepler';

// If the opening key's release never shows up (opened some other way).
const ARM_FALLBACK_MS = 1200;

/**
 * A menu opened by holding OK is there before the release, which would press
 * its first row: false until that press is over. The next OK goes down fresh
 * and counts at once, however quickly it follows. Not `held` (opened with
 * another key): always true.
 */
export function useOkArmed(held = true): () => boolean {
  const armedRef = useRef(!held);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const arm = (ms: number) => {
    if (armTimer.current) {
      clearTimeout(armTimer.current);
    }
    armTimer.current = setTimeout(() => (armedRef.current = true), ms);
  };
  useEffect(() => {
    if (!armedRef.current) {
      arm(ARM_FALLBACK_MS);
    }
    return () => {
      if (armTimer.current) {
        clearTimeout(armTimer.current);
      }
    };
  }, []);
  // 'held' until the opening OK goes up, then 'released' until a new OK goes
  // down: that key-down arms the rows, so its own press works. The opening
  // release's press (whichever side of its key-up it lands) finds them inert.
  const phase = useRef<'held' | 'released'>('held');
  // Registered once: kepler re-subscribes the native listener whenever the
  // handler identity changes, so it is held in a ref (as in PlayerScreen).
  const keyHandler = useRef<Parameters<typeof useTVEventHandler>[0]>(() => {});
  keyHandler.current = evt => {
    // Vega names OK 'enter' ('select' elsewhere).
    if (armedRef.current || (evt.eventType !== 'select' && evt.eventType !== 'enter')) {
      return;
    }
    if (evt.eventKeyAction === 1) {
      phase.current = 'released';
      arm(ARM_FALLBACK_MS);
    } else if (phase.current === 'released') {
      if (armTimer.current) {
        clearTimeout(armTimer.current);
      }
      armedRef.current = true;
    } else {
      // Repeats of the held key push the fallback back.
      arm(ARM_FALLBACK_MS);
    }
  };
  useTVEventHandler(useCallback(evt => keyHandler.current(evt), []));
  return useCallback(() => armedRef.current, []);
}
