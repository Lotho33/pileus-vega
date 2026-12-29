// SetProfilePreferences replaces the whole preferences blob, and two writers
// use it: the settings page (subtitle style, preferred language) and the
// plugin page (order, what the home shows). The blob and the queue live here
// and both go through it, so every payload is built on the blob the server
// last returned and only one write is in flight. A writer that builds on the
// snapshot of its own render — or that keeps a queue of its own — erases the
// other's write, on every device of the profile, with no error shown.

import {mycelium} from './api';
import type {ProfileResponse} from '../gen/auth';

let blob = '';
let writes: Promise<unknown> = Promise.resolve();

/** A page that opens hands over the blob its profile holds: another profile,
 * or one the server sent while the page was closed. */
export function adoptProfileBlob(json: string): void {
  blob = json;
}

/** Queued whole-blob write: `apply` runs on the blob the server last returned. */
export function writeProfileBlob(profileId: string, apply: (json: string) => string): Promise<ProfileResponse> {
  const send = writes
    .catch(() => {})
    .then(async () => {
      const r = await mycelium.setProfilePreferences(profileId, apply(blob));
      blob = r.preferencesJson;
      return r;
    });
  writes = send.catch(() => {});
  return send;
}