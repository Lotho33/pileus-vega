// Regressione: due OK sulle visibilità della home prima che il primo RPC
// risponda. SetProfilePreferences scrive il blob intero, quindi una scrittura
// costruita dallo snapshot del render annulla quella già in volo.
import React, {useEffect, useState} from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {ProfileResponse} from '../src/gen/auth';
import {CatalogDef, PluginInfo} from '../src/gen/media';
import {parsePluginPrefs} from '../src/core/prefs';

const INITIAL = '{"v":1,"subtitles":{"fontSize":32}}';

let bump: () => void = () => {};
const auth = {
  profile: {
    profileId: 'prof-1',
    name: 'Marco',
    avatarUrl: '',
    preferencesJson: INITIAL,
    pinProtected: false,
    unlocked: true,
    deviceTrusted: true,
  } as ProfileResponse,
  updateProfile(p: ProfileResponse) {
    auth.profile = {...auth.profile, ...p};
    bump();
  },
};
// Lazy: babel-plugin-jest-hoist runs the factory before the const exists.
const mockAuth = () => auth;

/** Blob sent, in order, and the answers still to be given (RPC latency). */
const sent: string[] = [];
const answers: Array<() => void> = [];
const mockWrite = jest.fn((_id: string, json: string) => {
  sent.push(json);
  return new Promise<ProfileResponse>(res => {
    answers.push(() => res({...auth.profile, preferencesJson: json}));
  });
});

jest.mock('../src/core/api', () => ({
  mycelium: {
    setProfilePreferences: (id: string, json: string) => mockWrite(id, json),
    getPluginSettings: () => Promise.resolve([]),
  },
}));
jest.mock('../src/state/auth', () => ({
  useAuth: () => mockAuth(),
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

import {PluginPage} from '../src/settings/PluginsPage';

const PLUGIN = PluginInfo.fromPartial({
  pluginId: 'p1',
  name: 'Film',
  catalogs: [
    CatalogDef.fromPartial({id: 'new', name: 'Novità'}),
    CatalogDef.fromPartial({id: 'top', name: 'Più votati'}),
  ],
});

function Screen() {
  const [, setTick] = useState(0);
  useEffect(() => {
    bump = () => setTick(t => t + 1);
    return () => {
      bump = () => {};
    };
  }, []);
  return <PluginPage plugin={PLUGIN} />;
}

function press(r: TestRenderer.ReactTestRenderer, label: string) {
  const row = r.root.findAll(n => n.props.label === label && typeof n.props.onPress === 'function');
  expect(row.length).toBe(1);
  act(() => row[0].props.onPress());
}

/** Let every in-flight write go out and answer, one at a time. */
async function drain() {
  for (let i = 0; i < 4; i++) {
    // Writes queued behind one another are only sent on a later microtask.
    await act(async () => {});
    const answer = answers.shift();
    if (!answer) {
      return;
    }
    await act(async () => {
      answer();
    });
  }
}

describe('two home-visibility toggles in a row', () => {
  beforeEach(() => {
    sent.length = 0;
    answers.length = 0;
    auth.profile = {...auth.profile, preferencesJson: INITIAL};
  });

  it('hiding two sections keeps both hidden', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<Screen />);
    });
    act(() => {
      press(r, 'Novità');
    });
    // Second OK before the first RPC answered.
    act(() => {
      press(r, 'Più votati');
    });
    await drain();

    expect(sent).toHaveLength(2);
    const stored = parsePluginPrefs(auth.profile.preferencesJson);
    expect(stored.catalogs.p1?.hidden.has('new')).toBe(true);
    expect(stored.catalogs.p1?.hidden.has('top')).toBe(true);
    // The other blocks of the blob survive too.
    expect(JSON.parse(auth.profile.preferencesJson).subtitles.fontSize).toBe(32);
  });

  it('hiding a section and the plugin keeps both', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<Screen />);
    });
    act(() => {
      press(r, 'Novità');
    });
    act(() => {
      press(r, 'Mostra nella home');
    });
    await drain();

    expect(sent).toHaveLength(2);
    const stored = parsePluginPrefs(auth.profile.preferencesJson);
    expect(stored.catalogs.p1?.hidden.has('new')).toBe(true);
    expect(stored.hidden.has('p1')).toBe(true);
  });
});