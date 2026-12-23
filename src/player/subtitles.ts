// Subtitles drawn by the app instead of KeplerCaptionsView, which takes no
// styling at all: this implements Shaka's TextDisplayer interface
// (shaka.extern.TextDisplayer), keeps the cues and answers "what text is
// on screen at time t". PlayerScreen renders that with the profile's
// subtitle style (pileus-player's Preferenze › Sottotitoli).

export interface ShakaCue {
  startTime: number;
  endTime: number;
  payload: string;
  nestedCues?: ShakaCue[];
  lineBreak?: boolean;
}

function cueText(c: ShakaCue): string {
  if (c.lineBreak) {
    return '\n';
  }
  const own = (c.payload ?? '').replace(/<[^>]*>/g, '');
  const nested = (c.nestedCues ?? []).map(cueText).join('');
  return own + nested;
}

export class CueStore {
  private cues: ShakaCue[] = [];
  // A cue's dedup key and its tag-stripped text, kept for as long as the cue
  // is stored: rebuilding them per append made a long run cost O(N²) regexes,
  // and textAt() re-stripped the same payload five times a second.
  private keys = new Map<string, ShakaCue>();
  private texts = new WeakMap<ShakaCue, string>();
  private visible = false;
  private listeners = new Set<() => void>();

  private text(c: ShakaCue): string {
    let t = this.texts.get(c);
    if (t === undefined) {
      t = cueText(c);
      this.texts.set(c, t);
    }
    return t;
  }

  private keyOf(c: ShakaCue): string {
    return `${c.startTime}|${c.endTime}|${this.text(c)}`;
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private changed() {
    this.listeners.forEach(cb => cb());
  }

  /** Text showing at `t` (seconds), '' when hidden or between cues. */
  textAt(t: number): string {
    if (!this.visible) {
      return '';
    }
    return this.cues
      .filter(c => c.startTime <= t && t < c.endTime)
      .map(c => this.text(c))
      .map(s => s.trim())
      .filter(Boolean)
      .join('\n');
  }

  // ── shaka.extern.TextDisplayer ──
  configure(_config: unknown) {}

  destroy(): Promise<void> {
    this.cues = [];
    this.keys.clear();
    this.changed();
    return Promise.resolve();
  }

  append(cues: ShakaCue[]) {
    for (const c of cues) {
      const key = this.keyOf(c);
      if (!this.keys.has(key)) {
        this.keys.set(key, c);
        this.cues.push(c);
      }
    }
    this.changed();
  }

  remove(startTime: number, endTime: number): boolean {
    this.cues = this.cues.filter(c => {
      if (c.startTime >= startTime && c.endTime <= endTime) {
        this.keys.delete(this.keyOf(c));
        return false;
      }
      return true;
    });
    this.changed();
    return true;
  }

  isTextVisible(): boolean {
    return this.visible;
  }

  setTextVisibility(on: boolean) {
    this.visible = on;
    this.changed();
  }

  setTextLanguage(_language: string) {}

  enableTextDisplayer() {}
}
