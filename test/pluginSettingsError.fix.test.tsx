// Regressione: un GetPluginSettings che fallisce non deve essere scambiato per
// «questo plugin non ha impostazioni per il profilo». Il catch di loadFields
// scriveva [] nel stato dei campi, quindi server irraggiungibile, sessione
// scaduta e plugin senza campi producevano la stessa nota, senza errore.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {ProfileResponse} from '../src/gen/auth';
import {PluginInfo} from '../src/gen/media';

const auth = {
  profile: {
    profileId: 'prof-1',
    name: 'Marco',
    avatarUrl: '',
    preferencesJson: '',
    pinProtected: false,
    unlocked: true,
    deviceTrusted: true,
  } as ProfileResponse,
  updateProfile(p: ProfileResponse) {
    auth.profile = {...auth.profile, ...p};
  },
};
// Lazy: babel-plugin-jest-hoist runs the factory before the const exists.
const mockAuth = () => auth;

/** What getPluginSettings answers: a list, or a failure. */
let mockAnswer: (id: string) => Promise<unknown> = () => Promise.resolve([]);
const mockGet = jest.fn((id: string) => mockAnswer(id));

jest.mock('../src/core/api', () => ({
  mycelium: {
    getPluginSettings: (id: string) => mockGet(id),
    setProfilePreferences: (id: string, json: string) =>
      Promise.resolve({...auth.profile, preferencesJson: json} as ProfileResponse),
  },
}));
jest.mock('../src/state/auth', () => ({
  useAuth: () => mockAuth(),
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
// Il vero Spinner è un Animated.loop: un timer vivo dopo il teardown fa
// fallire il worker.
jest.mock('../src/components/Spinner', () => ({
  Spinner: () => require('react').createElement(require('react-native').View, {accessibilityLabel: 'Caricamento'}),
}));

import {PluginPage} from '../src/settings/PluginsPage';

const PLUGIN = PluginInfo.fromPartial({pluginId: 'p1', name: 'Film'});
const EMPTY_NOTE = 'Questo plugin non ha impostazioni per il profilo.';

/** Every caption on screen, so a failure reads as a list of words. */
function text(t: TestRenderer.ReactTestRenderer): string {
  const out: string[] = [];
  const walk = (i: TestRenderer.ReactTestInstance) => {
    if (typeof i.props.accessibilityLabel === 'string') {
      out.push(i.props.accessibilityLabel);
    }
    for (const c of i.children) {
      if (typeof c === 'string') {
        out.push(c);
      } else {
        walk(c);
      }
    }
  };
  walk(t.root);
  return out.join(' | ');
}

describe('PluginPage: la configurazione che non si carica', () => {
  beforeEach(() => {
    mockGet.mockClear();
    mockAnswer = () => Promise.resolve([]);
  });

  it('control: una risposta vuota dice che il plugin non ha impostazioni', async () => {
    let t!: TestRenderer.ReactTestRenderer;
    act(() => {
      t = TestRenderer.create(<PluginPage plugin={PLUGIN} />);
    });
    await act(async () => {});

    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(text(t)).toContain(EMPTY_NOTE);
    act(() => {
      t.unmount();
    });
  });

  it('un GetPluginSettings che fallisce non mostra «nessuna impostazione»', async () => {
    mockAnswer = () => Promise.reject(new Error('server unreachable'));
    let t!: TestRenderer.ReactTestRenderer;
    act(() => {
      t = TestRenderer.create(<PluginPage plugin={PLUGIN} />);
    });
    await act(async () => {});

    const all = text(t);
    // The failure is not the empty state…
    expect(all).not.toContain(EMPTY_NOTE);
    // …and the user can read that the settings did not arrive.
    expect(all).toContain('server unreachable');
    // The spinner is gone too: nothing is still loading.
    expect(all).not.toContain('Caricamento');
    act(() => {
      t.unmount();
    });
  });
});
