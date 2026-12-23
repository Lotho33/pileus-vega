// The phone retries right after a refuse (or a timeout): the same fromDeviceId
// asks again while the last dialog is still fading out (Presence keeps it
// mounted for POPUP_OUT_MS). The new request must be answerable and must get
// its own 60 s window.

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
import {
  answerRemoteAccess,
  applyRemoteCommand,
  onRemoteAccessAsks,
  remoteAccessAsking,
  RemoteAccessAsk,
} from '../src/core/remote';
import {RemoteCommand} from '../src/gen/media';

const ask = (from: string): RemoteCommand =>
  RemoteCommand.fromPartial({fromDeviceId: from, fromLabel: 'Pixel 8', accessRequest: {fromProfileName: 'Marco'}});

function press(r: TestRenderer.ReactTestRenderer, label: string) {
  const b = r.root.find(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
  act(() => b.props.onPress());
}

describe('the same phone asks again while the dialog fades out', () => {
  beforeEach(() => {
    mockAnswer.mockClear();
    mockBacks.length = 0;
    jest.useFakeTimers();
    // core/remote keeps the requests waiting at module level: one left over by
    // the previous test would sit under this one's dialog.
    let pending: RemoteAccessAsk[] = [];
    const off = onRemoteAccessAsks(list => (pending = list));
    off();
    pending.forEach(a => answerRemoteAccess(a));
  });
  afterEach(() => jest.useRealTimers());

  it('Consenti answers the retry', () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<RemoteAccessHost />);
    });
    act(() => applyRemoteCommand(ask('phone-1')));
    press(r, 'Rifiuta'); // answered: the dialog starts its fade-out
    expect(mockAnswer).toHaveBeenLastCalledWith('phone-1', false);
    // Inside POPUP_OUT_MS the phone asks again.
    act(() => applyRemoteCommand(ask('phone-1')));
    expect(remoteAccessAsking()).toBe(true);
    expect(JSON.stringify(r.toJSON())).toContain('Pixel 8 (Marco) vuole usare il telecomando');
    press(r, 'Consenti');
    expect(mockAnswer).toHaveBeenLastCalledWith('phone-1', true);
    expect(mockAnswer).toHaveBeenCalledTimes(2);
    expect(remoteAccessAsking()).toBe(false);
    act(() => jest.advanceTimersByTime(500)); // the fade-out
    expect(r.toJSON()).toBeNull();
  });

  it('Back refuses the retry', () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<RemoteAccessHost />);
    });
    act(() => applyRemoteCommand(ask('phone-2')));
    act(() => {
      mockBacks[mockBacks.length - 1]();
    });
    expect(mockAnswer).toHaveBeenLastCalledWith('phone-2', false);
    act(() => applyRemoteCommand(ask('phone-2')));
    act(() => {
      mockBacks[mockBacks.length - 1]();
    });
    expect(mockAnswer).toHaveBeenCalledTimes(2);
    expect(remoteAccessAsking()).toBe(false);
    act(() => jest.advanceTimersByTime(500)); // the fade-out
    expect(r.toJSON()).toBeNull();
  });

  it('the retry still closes by itself after 60 s', () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<RemoteAccessHost />);
    });
    act(() => applyRemoteCommand(ask('phone-3')));
    act(() => jest.advanceTimersByTime(60050)); // no answer: it starts fading out
    act(() => applyRemoteCommand(ask('phone-3'))); // the phone retries at once
    expect(remoteAccessAsking()).toBe(true);
    act(() => jest.advanceTimersByTime(61000));
    expect(remoteAccessAsking()).toBe(false);
    act(() => jest.advanceTimersByTime(500)); // the fade-out
    expect(r.toJSON()).toBeNull();
    expect(mockAnswer).not.toHaveBeenCalled();
  });
});
