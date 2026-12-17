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
import {applyRemoteCommand, remoteAccessAsking, remoteAccessMessage} from '../src/core/remote';
import {RemoteCommand} from '../src/gen/media';

const ask = (from: string): RemoteCommand =>
  RemoteCommand.fromPartial({fromDeviceId: from, fromLabel: 'Pixel 8', accessRequest: {fromProfileName: 'Marco'}});

function press(r: TestRenderer.ReactTestRenderer, label: string) {
  const b = r.root.find(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
  act(() => b.props.onPress());
}

describe('remote access request on the TV', () => {
  beforeEach(() => {
    mockAnswer.mockClear();
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('says who asks', () => {
    expect(remoteAccessMessage('Pixel 8', 'Marco')).toBe('Pixel 8 (Marco) vuole usare il telecomando');
    expect(remoteAccessMessage('Pixel 8', '')).toBe('Pixel 8 vuole usare il telecomando');
    expect(remoteAccessMessage('', '')).toBe('Un telefono vuole usare il telecomando');
  });

  it('Consenti and Rifiuta answer; one dialog per phone', () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<RemoteAccessHost />);
    });
    act(() => {
      applyRemoteCommand(ask('phone-1'));
      applyRemoteCommand(ask('phone-1'));
      applyRemoteCommand(ask('phone-2'));
    });
    expect(remoteAccessAsking()).toBe(true);
    expect(JSON.stringify(r.toJSON())).toContain('Pixel 8 (Marco) vuole usare il telecomando');
    press(r, 'Consenti');
    expect(mockAnswer).toHaveBeenLastCalledWith('phone-1', true);
    // The second phone's request comes next.
    press(r, 'Rifiuta');
    expect(mockAnswer).toHaveBeenLastCalledWith('phone-2', false);
    expect(mockAnswer).toHaveBeenCalledTimes(2);
    expect(remoteAccessAsking()).toBe(false);
    act(() => jest.advanceTimersByTime(500)); // the fade-out
    expect(r.toJSON()).toBeNull();
  });

  it('Back refuses', () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<RemoteAccessHost />);
    });
    act(() => applyRemoteCommand(ask('phone-3')));
    act(() => {
      mockBacks[mockBacks.length - 1]();
    });
    expect(mockAnswer).toHaveBeenLastCalledWith('phone-3', false);
    act(() => jest.advanceTimersByTime(500)); // the fade-out
    expect(r.toJSON()).toBeNull();
  });

  it('closes by itself after 60 s without answering', () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<RemoteAccessHost />);
    });
    act(() => applyRemoteCommand(ask('phone-4')));
    act(() => jest.advanceTimersByTime(59000));
    expect(r.toJSON()).not.toBeNull();
    act(() => jest.advanceTimersByTime(2000));
    act(() => jest.advanceTimersByTime(500)); // the fade-out
    expect(r.toJSON()).toBeNull();
    expect(mockAnswer).not.toHaveBeenCalled();
    expect(remoteAccessAsking()).toBe(false);
  });
});

describe('remote text', () => {
  it('goes to the newest search open, back to the older one when it closes', () => {
    const {attachRemoteText, detachRemoteText} = require('../src/core/remote');
    const quick: string[] = [];
    const full: string[] = [];
    const q = (t: string) => quick.push(t);
    const f = (t: string) => full.push(t);
    attachRemoteText(q);
    attachRemoteText(f);
    applyRemoteCommand(RemoteCommand.fromPartial({text: 'one piece'}));
    detachRemoteText(f);
    applyRemoteCommand(RemoteCommand.fromPartial({text: 'naruto'}));
    detachRemoteText(q);
    expect(full).toEqual(['one piece']);
    expect(quick).toEqual(['naruto']);
  });
});
