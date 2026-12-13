// Whether this device should start in "Hardware modesto" (lowPower.ts):
// Vega's devices draw the app comfortably, so no. The web build has its
// own answer (lowEnd.web.ts).
export function detectLowEnd(): boolean {
  return false;
}
