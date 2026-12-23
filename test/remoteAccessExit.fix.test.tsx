// Leaving the profile (token expired, Back on the profile screen): a phone's
// waiting request must not stay on screen over the profiles/pairing screen,
// where its trapped focus would block every key until its 60 s timeout.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockAnswer = jest.fn(async (_id: string, _allow: boolean) => ({}));
jest.mock('../src/core/api', () => ({
  mycelium: {answerRemoteAccess: (id: string, allow: boolean) => mockAnswer(id, allow)},
}));
const mockBacks: Array<() => boolean> = [];
// react-native is this module under jest (moduleNameMapper): keep it whole,
// only the TV hooks change.
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  // A Proxy, not a spread: the module's exports are lazy getters.
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({
      addEventListener: (_: string, fn: () => boolean) => {
        mockBacks.push(fn);
        return {remove: () => mockBacks.splice(mockBacks.indexOf(fn), 1)};
      },
    }),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {RemoteAccessHost} from '../src/components/RemoteAccessDialog';
import {applyRemoteCommand, remoteAccessAsking, setRemoteEnabled} from '../src/core/remote';
import {RemoteCommand} from '../src/gen/media';

const ask = (from: string): RemoteCommand =>
  RemoteCommand.fromPartial({fromDeviceId: from, fromLabel: 'Pixel 8', accessRequest: {fromProfileName: 'Marco'}});

describe('a waiting remote request and the profile', () => {
  beforeEach(() => {
    mockAnswer.mockClear();
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('leaves the screen free when the profile is exited', () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<RemoteAccessHost />);
    });
    act(() => applyRemoteCommand(ask('phone-5')));
    expect(remoteAccessAsking()).toBe(true);
    expect(JSON.stringify(r.toJSON())).toContain('Pixel 8 (Marco) vuole usare il telecomando');
    // HomeScreen unmounts on exitProfile / sessionExpired.
    act(() => setRemoteEnabled(false));
    expect(remoteAccessAsking()).toBe(false);
    act(() => jest.advanceTimersByTime(500)); // the fade-out
    expect(r.toJSON()).toBeNull();
    // Nothing to answer any more: the request expires on the server by itself.
    expect(mockAnswer).not.toHaveBeenCalled();
    expect(mockBacks).toHaveLength(0);
  });
});
