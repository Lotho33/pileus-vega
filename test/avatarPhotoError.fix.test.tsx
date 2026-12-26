// Regressione (audit M1): una foto profilo oltre MAX_BYTES non entra in cache
// e il rifiuto non viene ricordato da nessuna parte, così ogni mount della
// schermata profili la riscarica intera via XHR (che in JS arriva a 512 KB di
// base64 prima di scartarla); e il <Image> di Photo() non ha onError, quindi
// una foto che non si carica (404, host irraggiungibile) lascia il riquadro
// grigio per sempre, mentre Gradient.tsx rimbalza su un fallback.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {Image} from 'react-native';
import AsyncStorage from '@amazon-devices/react-native-async-storage__async-storage';
import {cachedAvatar} from '../src/core/avatarCache';
import {Avatar} from '../src/components/Avatar';
import {Gradient} from '../src/components/Gradient';

const PHOTO_BAD = '/profile-avatar/gone?v=9';
const sent: string[] = [];
let next: {status: number; bytes: number} = {status: 200, bytes: 0};

class FakeXHR {
  status = 0;
  response: ArrayBuffer | null = null;
  timeout = 0;
  onload?: () => void;
  onerror?: () => void;
  ontimeout?: () => void;
  open(_m: string, u: string) {
    sent.push(u);
  }
  getResponseHeader() {
    return 'image/jpeg';
  }
  send() {
    setTimeout(() => {
      this.status = next.status;
      this.response = new Uint8Array(next.bytes).buffer;
      this.onload?.();
    }, 0);
  }
}

const writesFor = (part: string) =>
  ((AsyncStorage.setItem as unknown as jest.Mock).mock.calls as [string, string][]).filter(([k]) => k.includes(part));

beforeEach(() => {
  (globalThis as any).XMLHttpRequest = FakeXHR;
});

test('una foto oltre MAX_BYTES non è riscaricata a ogni mount', async () => {
  next = {status: 200, bytes: 600 * 1024};
  sent.length = 0;
  const url = 'http://myc.test/profile-avatar/big?v=1';
  expect(await cachedAvatar(url)).toBeNull();
  expect(await cachedAvatar(url)).toBeNull();
  // Due mount = due download identici da 600 KB prima della correzione.
  expect(sent).toHaveLength(1);
  expect(writesFor('big')).toHaveLength(0);
});

test('la stessa foto sotto MAX_BYTES viene invece messa in cache (controllo)', async () => {
  next = {status: 200, bytes: 100 * 1024};
  sent.length = 0;
  const url = 'http://myc.test/profile-avatar/small?v=1';
  const first = await cachedAvatar(url);
  expect(first).toMatch(/^data:image\/jpeg;base64,/);
  expect(await cachedAvatar(url)).toBe(first);
  expect(sent).toHaveLength(1);
  expect(writesFor('small')).toHaveLength(1);
});

test('Avatar con una foto che non si carica: onError e fallback integrato', async () => {
  next = {status: 404, bytes: 0};
  sent.length = 0;
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<Avatar name="Anna" url={PHOTO_BAD} size={40} radius={20} />);
  });
  // Lascia finire il download (XHR: la risposta arriva su un timer).
  await act(async () => {
    await new Promise<void>(res => setTimeout(res, 1));
  });
  const images = r.root.findAllByType(Image);
  expect(images).toHaveLength(1);
  expect(images[0].props.source.uri).toContain(PHOTO_BAD);
  expect(typeof images[0].props.onError).toBe('function');
  act(() => {
    images[0].props.onError();
  });
  // Dopo l'errore non si riprova con l'url morto: si vede l'avatar integrato.
  expect(r.root.findAllByType(Image).map(n => n.props.source.uri)).not.toContain(PHOTO_BAD);
  expect(r.root.findAllByType(Gradient)).toHaveLength(1);
  act(() => {
    r.unmount();
  });
});
