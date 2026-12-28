// Samsung's own player reads a song in AAC (player/fragmented.ts) as a plain
// MP4 and stops at the end of its first fragment, ten seconds in: such a file
// goes through MSE, everything else (podcasts are MP3) straight to <audio>.

import {DASH_TYPE, fragmentedAudio} from '../player/fragmented';
import {loadShaka} from '../player/shakaSetup';

export async function setSource(
  a: {src: string},
  url: string,
  onError: (message: string) => void,
  /** It can be played: a play() asked for before is lost, the player reloads the element. */
  onReady: () => void,
): Promise<() => void> {
  const song = await fragmentedAudio(url);
  if (!song) {
    a.src = url;
    onReady();
    return () => {};
  }
  const shaka = loadShaka();
  const player = new shaka.Player();
  let gone = false;
  const failed = (e: any) => !gone && onError(`shaka ${e?.code ?? e?.message ?? '?'}`);
  player.addEventListener('error', (e: any) => failed(e?.detail));
  const letGo = () => {
    gone = true;
    Promise.resolve(player.destroy()).catch(() => {});
  };
  // Not awaited: whoever changes song meanwhile must be able to let it go.
  Promise.resolve(player.attach(a))
    .then(() => gone || player.load(song, null, DASH_TYPE))
    .then(() => gone || onReady())
    .catch(failed);
  return letGo;
}
