// Music and podcasts: their picture is a square cover, not a film's poster or
// backdrop. Never stretched over the screen (544 px drawn 1920 wide is a
// blur): it is shown square, no larger than the host can fill sharply.

export const isAudioType = (mediaType: string | undefined): boolean =>
  mediaType === 'music' || mediaType === 'podcast';

// Plugins that hold nothing else, as PluginKinds in pileus-player: a
// Continue Watching row only says which plugin it comes from.
const audioPlugins = new Set<string>();

export function notePlugins(
  plugins: {pluginId: string; capabilities?: string[]; catalogs?: {type: string}[]}[],
): void {
  for (const p of plugins) {
    const caps = p.capabilities ?? [];
    const types = (p.catalogs ?? []).map(c => c.type);
    if (caps.includes('music') || caps.includes('podcast') || (types.length > 0 && types.every(isAudioType))) {
      audioPlugins.add(p.pluginId);
    } else if (types.length) {
      audioPlugins.delete(p.pluginId);
    }
  }
}

export const isAudioPlugin = (pluginId: string): boolean => audioPlugins.has(pluginId);

/** The same picture as large as its host gives it (cover_art.dart fullCoverUrl). */
export function fullCoverUrl(url: string): string {
  if (/googleusercontent\.com|ggpht\.com/.test(url)) {
    return url.replace(/=w\d+-h\d+[^/]*$/, '=w1200-h1200-l90-rj').replace(/=s\d+[^/]*$/, '=s1200');
  }
  if (url.includes('mzstatic.com')) {
    return url.replace(/\/\d+x\d+(?:bb|cc|sr)?(?:-\d+)?\.(jpg|png|webp)$/, '/1200x1200bb.$1');
  }
  return url;
}
