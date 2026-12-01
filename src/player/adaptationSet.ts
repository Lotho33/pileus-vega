// The variants ABR may move between: Shaka's own grouping, widened past MIME
// types it only guessed.
//
// Shaka's PreferenceBasedCriteria builds an AdaptationSet from the variant it
// prefers and adds only variants "compatible" with it — same MIME type and
// codecs included. Its HLS parser loads a rendition's playlist only when it
// first plays it, and until then gives it a fallback type, video/mp4. On
// mycelium's proxy (segments named .ts) the rendition playback opened on came
// out video/mp2t and every other one video/mp4, so the set held a single
// quality: ABR had nothing to move to, and the picture stayed wherever the
// first choice landed (one tier down, or the lowest) whatever the network
// did. The quality menu still listed every variant.
//
// Here the set is rebuilt with every variant that shares the chosen one's
// audio (language, label, channels, role, group) and codec families, MIME type
// aside. Switching to a rendition not loaded yet loads its playlist first,
// which sets its real type, so nothing changes codec under the decoder.

export function codecFamily(codecs: string | undefined): string {
  return (codecs ?? '')
    .split(',')
    .map(c => c.trim().split('.')[0].toLowerCase())
    .filter(Boolean)
    .sort()
    .join(',');
}

function sameRoles(a: string[] | undefined, b: string[] | undefined): boolean {
  const x = [...(a ?? [])].sort().join('|');
  const y = [...(b ?? [])].sort().join('|');
  return x === y;
}

/** Whether `v` can sit in one ABR group with `root`, MIME type aside. */
export function sameFamily(root: any, v: any): boolean {
  if (!!root.audio !== !!v.audio || !!root.video !== !!v.video) {
    return false;
  }
  if (root.language !== v.language) {
    return false;
  }
  const a = root.audio;
  const b = v.audio;
  if (a && b) {
    if (
      a.language !== b.language ||
      (a.label ?? '') !== (b.label ?? '') ||
      (a.channelsCount ?? 0) !== (b.channelsCount ?? 0) ||
      !!a.spatialAudio !== !!b.spatialAudio ||
      a.groupId !== b.groupId ||
      !sameRoles(a.roles, b.roles) ||
      codecFamily(a.codecs) !== codecFamily(b.codecs)
    ) {
      return false;
    }
  }
  const c = root.video;
  const d = v.video;
  if (c && d) {
    if (!sameRoles(c.roles, d.roles) || codecFamily(c.codecs) !== codecFamily(d.codecs)) {
      return false;
    }
  }
  return true;
}

/**
 * Wraps Shaka's default AdaptationSetCriteria (from the player's
 * configuration) and widens each set it creates; `AdaptationSet` is
 * shaka.media.AdaptationSet.
 */
export class FamilyCriteria {
  private last: any = null;

  constructor(private readonly base: any, private readonly AdaptationSet: any) {}

  configure(config: any) {
    this.base.configure(config);
  }

  getConfiguration() {
    return this.base.getConfiguration();
  }

  create(variants: any[]) {
    const set = this.base.create(variants);
    const members: any[] = Array.from(set.values());
    const root = members[0];
    const extra = root ? variants.filter(v => !members.includes(v) && sameFamily(root, v)) : [];
    // compareCodecs false: the MIME check is the one being skipped; codec
    // families were matched above.
    this.last = extra.length ? new this.AdaptationSet(root, members.concat(extra), false) : set;
    return this.last;
  }

  getLastAdaptationSet() {
    return this.last;
  }
}
