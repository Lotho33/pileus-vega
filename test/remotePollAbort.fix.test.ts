// The remote control's long poll (core/remote.ts): leaving the profile or
// going to the background must cancel the PollRemote that is in flight. Left
// open it holds a mycelium connection until its 35 s deadline, and coming back
// to the foreground starts another one on top of it.
const appStateListeners: Array<(s: string) => void> = [];

// Under jest AppState.currentState is a jest.fn() and its subscription is a
// mock: an AppState that reports a state and really fires 'change'.
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const over: Record<string, unknown> = {
    AppState: {
      currentState: 'active',
      addEventListener: (_: string, fn: (s: string) => void) => {
        appStateListeners.push(fn);
      },
      removeEventListener: () => {},
    },
  };
  // A Proxy, not a spread: the module's exports are lazy getters.
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

interface LivePoll {
  aborted: boolean;
}
const polls: LivePoll[] = [];

jest.mock('../src/core/api', () => {
  const {GrpcError, GrpcStatus} = jest.requireActual('../src/core/grpcWeb');
  return {
    mycelium: {
      // A long poll that never answers: the server holds it open until the TV
      // cancels it or its deadline runs out.
      pollRemote: (_req: unknown, signal?: AbortSignal) =>
        new Promise((_resolve, reject) => {
          const poll: LivePoll = {aborted: false};
          polls.push(poll);
          const cancel = () => {
            poll.aborted = true;
            reject(new GrpcError(GrpcStatus.CANCELLED, 'Annullato'));
          };
          if (signal?.aborted) {
            cancel();
            return;
          }
          signal?.addEventListener('abort', cancel);
        }),
      reportRemoteState: async () => ({}),
    },
  };
});

import {setRemoteEnabled} from '../src/core/remote';

const drain = async () => {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
};
const live = () => polls.filter(p => !p.aborted);
const changeApp = (s: string) => appStateListeners.forEach(l => l(s));

describe('the remote long poll is cancelled, not left open', () => {
  beforeEach(() => {
    polls.length = 0;
    setRemoteEnabled(true);
  });
  afterEach(async () => {
    setRemoteEnabled(false);
    await drain();
  });

  it('starts one poll inside a profile', () => {
    expect(polls).toHaveLength(1);
    expect(live()).toHaveLength(1);
  });

  it('cancels the poll in flight when the TV leaves the profile', async () => {
    setRemoteEnabled(false);
    await drain();
    expect(polls[0].aborted).toBe(true);
    expect(live()).toHaveLength(0);
  });

  it('cancels it in the background and does not stack one per cycle', async () => {
    changeApp('background');
    await drain();
    // Nothing keeps polling while the TV is not on screen.
    expect(live()).toHaveLength(0);

    for (let i = 0; i < 3; i++) {
      changeApp('active');
      await drain();
      changeApp('background');
      await drain();
    }
    changeApp('active');
    await drain();
    // Four background → foreground cycles: one poll open, not four.
    expect(live()).toHaveLength(1);
    expect(polls.filter(p => p.aborted)).toHaveLength(polls.length - 1);
  });
});
