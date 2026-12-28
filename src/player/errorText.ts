// What the player says when a video fails. Shaka's own message is a dump
// (JSON, stack, paths of the machine that built the app): it goes to the log,
// without addresses, and the screen gets a sentence with the code.

/** CONTENT_UNSUPPORTED_BY_BROWSER: the device plays none of the variants. */
const UNSUPPORTED = 4032;
/** BAD_HTTP_STATUS: data is [uri, status, …]. */
const BAD_HTTP_STATUS = 1001;

const generic = (code: unknown) =>
  code ? `Riproduzione non riuscita (codice ${code}).` : 'Riproduzione non riuscita.';

// PlayerScreen reads "HTTP 409" here: another device took the playback.
const http = (status: unknown) => `Il server non ha fornito il video (HTTP ${status ?? '?'}).`;

export function shakaErrorText(detail: any): string {
  const code = detail?.code;
  if (code === BAD_HTTP_STATUS && Array.isArray(detail.data)) {
    return http(detail.data[1]);
  }
  if (code === UNSUPPORTED) {
    return 'Questa TV non riesce a riprodurre il formato di questo video (codice 4032).';
  }
  return generic(code);
}

/** The video element's own error (files played without Shaka). */
export function mediaErrorText(err: any): string {
  const status = /\bHTTP (\d{3})\b/.exec(String(err?.message ?? ''))?.[1];
  return status ? http(status) : generic(err?.code);
}

/** An error for the log: addresses lose host and query (they carry keys). */
export function errorForLog(e: any): string {
  let data = '';
  try {
    data = JSON.stringify(e?.data ?? []);
  } catch {
    // Not serializable: the message is enough.
  }
  return `code=${e?.code ?? '?'} ${e?.message ?? ''} ${data}`
    .replace(
      /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'\\,)\]}]+/gi,
      u => `…/${u.split(/[?#]/)[0].split('/').slice(3).pop() ?? ''}`,
    )
    .replace(/((?:api_?key|token)["']?\s*[=:]\s*["']?)[^\s"'&\\,)]+/gi, '$1…')
    .slice(0, 1200);
}
