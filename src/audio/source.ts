// Gives the player its address. Vega's AudioPlayer reads a song in AAC as it
// is (source.web.ts is for the TVs that don't). Returns what lets it go.

export async function setSource(
  a: {src: string},
  url: string,
  _onError: (message: string) => void,
  onReady: () => void,
): Promise<() => void> {
  a.src = url;
  onReady();
  return () => {};
}
