// @amazon-devices/kepler-media-controls: types only on the web build (the
// system media session doesn't exist in a Tizen web app).
export type IMediaControlHandlerAsync = Record<string, (...a: any[]) => Promise<void>>;
export type ITimeValue = {seconds: number; nanoseconds?: number};
