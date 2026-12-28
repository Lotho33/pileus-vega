// What ties the music to the app: the remote's media keys, the end of the
// session, and the server's "continue listening" rows (HomeScreen).

import {useEffect} from 'react';
import {Platform} from 'react-native';
import {useKeplerAppStateManager, useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {audio} from './controller';

export function useAudioHost(o: {videoOpen: boolean; onProgress: () => void}) {
  const app = useKeplerAppStateManager();
  useEffect(() => {
    audio.instance = () => app.getComponentInstance();
  }, [app]);
  const {onProgress, videoOpen} = o;
  useEffect(() => {
    audio.onProgress = onProgress;
    return () => {
      audio.onProgress = () => {};
    };
  }, [onProgress]);
  // Another profile, or no longer paired: nothing goes on playing.
  useEffect(() => () => audio.stop(), []);
  // On Vega they come through the media session (engine.ts).
  useTVEventHandler(evt => {
    if (Platform.OS !== 'web' || videoOpen || !audio.active || evt.eventKeyAction === 1) {
      return;
    }
    const act: {[k: string]: () => void} = {
      playpause: audio.toggle,
      play: audio.resume,
      pause: audio.pause,
      stop: audio.stop,
      fastforward: () => audio.keys.seekBy(1),
      rewind: () => audio.keys.seekBy(-1),
      skip_forward: audio.next,
      skip_backward: audio.previous,
    };
    act[evt.eventType.toLowerCase()]?.();
  });
}
