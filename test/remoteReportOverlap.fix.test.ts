// While a player is open the TV reports what it shows every 5 s
// (POSITION_EVERY_MS) and ReportRemoteState has an 8 s deadline: on a slow link
// a report is still open when the next tick fires. With no guard the reports
// pile up (nothing numbers them either) and reach mycelium in whichever order
// they answer, so the phone is left with the state of a few seconds before.
type Sent = {phase?: number; position?: number};
const mockStarted: Sent[] = []; // the order the TV sent them
const mockLanded: Sent[] = []; // the order mycelium got them
const mockOpen: Array<() => void> = []; // the reports still waiting for an answer
let mockInFlight = 0;
let mockMaxInFlight = 0;

jest.mock('../src/core/api', () => ({
  mycelium: {
    // Never answers on its own: the test decides when each report lands.
    reportRemoteState: (s: Sent) =>
      new Promise<void>(resolve => {
        mockInFlight += 1;
        mockMaxInFlight = Math.max(mockMaxInFlight, mockInFlight);
        mockStarted.push(s);
        mockOpen.push(() => {
          mockInFlight -= 1;
          mockLanded.push(s);
          resolve();
        });
      }),
    // The long poll stays open for the whole test: nothing else runs here.
    pollRemote: (_req: unknown, signal?: AbortSignal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('Annullato')));
      }),
  },
}));

import {attachRemotePlayer, detachRemotePlayer, RemotePlayerControl, setRemoteEnabled} from '../src/core/remote';

const drain = async () => {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
};

describe('the 5 s reports do not pile up on a slow link', () => {
  let position = 0;
  const control: RemotePlayerControl = {
    state: () => ({phase: 2, position}),
    handle: () => {},
  };

  beforeEach(() => {
    jest.useFakeTimers();
    mockStarted.length = 0;
    mockLanded.length = 0;
    mockOpen.length = 0;
    mockInFlight = 0;
    mockMaxInFlight = 0;
    position = 0;
    setRemoteEnabled(true);
    attachRemotePlayer(control);
  });

  afterEach(async () => {
    detachRemotePlayer(control);
    setRemoteEnabled(false);
    // remote.ts keeps the throttle timer at module level: let it run out, or
    // the next test would find it still set and get no report at all.
    jest.advanceTimersByTime(60000);
    mockOpen.splice(0).forEach(answer => answer());
    await drain();
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('has at most one report open when the tick fires again', async () => {
    jest.advanceTimersByTime(250); // the first report (attaching asks for one)
    await drain();
    expect(mockStarted).toHaveLength(1);

    // That report is still open: two more ticks go by.
    jest.advanceTimersByTime(5000);
    await drain();
    jest.advanceTimersByTime(5000);
    await drain();

    expect(mockMaxInFlight).toBe(1);
    expect(mockStarted).toHaveLength(1);
  });

  it('lands the newest state last, not an older report', async () => {
    jest.advanceTimersByTime(250);
    await drain();
    position = 120; // the film moves on while the first report is open
    jest.advanceTimersByTime(5000);
    await drain();

    // The newest request answers first, so the older one lands last — what
    // happens when one request comes back over a slower path than the next.
    for (let i = 0; i < 5; i++) {
      const answer = mockOpen.pop();
      if (!answer) {
        break;
      }
      answer();
      await drain();
    }

    expect(mockLanded.length).toBeGreaterThan(0);
    expect(mockLanded[mockLanded.length - 1].position).toBe(120);
  });
});
