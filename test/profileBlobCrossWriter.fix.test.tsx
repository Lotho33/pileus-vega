// Regressione: i due writer del blob profilo (Preferenze: stile dei
// sottotitoli; Plugin: «Mostra nella home») devono costruire il payload sullo
// stesso blob e mandare una scrittura alla volta. SetProfilePreferences
// sostituisce il blob intero, quindi la pagina dei plugin — che costruiva sul
// snapshot del render — cancellava in silenzio la scrittura dei sottotitoli
// già in volo.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {ProfileResponse} from '../src/gen/auth';
import {CatalogDef, PluginInfo} from '../src/gen/media';
import {parsePluginPrefs, parseSubtitleStyle} from '../src/core/prefs';

const DEVICE = 'tv-1';
const PROFILE_ID = 'p-1';
const SIZE_ROW = 'Dimensione';
const HOME_ROW = 'Mostra nella home';

const INITIAL_BLOB = JSON.stringify({
  v: 1,
  deviceSubtitles: {[DEVICE]: {fontSize: 32, colorArgb: 0xffffffff, bgEnabled: false, bottomPadding: 40}},
});

/** What the server holds: every write replaces the whole blob. */
let mockStored = INITIAL_BLOB;
/** Every payload sent, in order, and the answer still to be given. */
const mockWrites: string[] = [];
const answers: Array<() => void> = [];
const mockSetPreferences = jest.fn((profileId: string, json: string) => {
  mockWrites.push(json);
  return new Promise<ProfileResponse>(res => {
    answers.push(() => {
      mockStored = json;
      res(ProfileResponse.fromPartial({profileId, preferencesJson: json}));
    });
  });
});

jest.mock('../src/core/api', () => ({
  mycelium: {
    setProfilePreferences: (id: string, json: string) => mockSetPreferences(id, json),
    getPluginSettings: () => Promise.resolve([]),
  },
}));

let mockProfile: ProfileResponse = ProfileResponse.fromPartial({
  profileId: PROFILE_ID,
  name: 'Marco',
  avatarUrl: '',
  preferencesJson: INITIAL_BLOB,
});

jest.mock('../src/state/auth', () => ({
  useAuth: () => ({
    profile: mockProfile,
    session: {deviceId: DEVICE, deviceJwt: 'j', serverUrl: 'https://s'},
    updateProfile: (p: ProfileResponse) => {
      mockProfile = {...mockProfile, ...p};
    },
  }),
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

import {PreferencesPage} from '../src/settings/PreferencesPage';
import {PluginPage} from '../src/settings/PluginsPage';

const PLUGIN = PluginInfo.fromPartial({
  pluginId: 'p1',
  name: 'Film',
  catalogs: [CatalogDef.fromPartial({id: 'new', name: 'Novità'})],
});

function press(r: TestRenderer.ReactTestRenderer, label: string) {
  const n = r.root.findByProps({accessibilityLabel: label});
  act(() => {
    n.props.onPress();
  });
}

/** Let every in-flight write go out and answer, one at a time. */
async function drain() {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      for (let j = 0; j < 10; j++) {
        await Promise.resolve();
      }
    });
    const answer = answers.shift();
    if (!answer) {
      return;
    }
    await act(async () => {
      answer();
    });
  }
}

/** Let the writes queued so far reach the transport. */
async function drainOne() {
  await act(async () => {
    for (let i = 0; i < 10; i++) {
      await Promise.resolve();
    }
  });
}

describe('the subtitle write and the plugin write on the same blob', () => {
  beforeEach(() => {
    mockWrites.length = 0;
    answers.length = 0;
    mockStored = INITIAL_BLOB;
    mockProfile = ProfileResponse.fromPartial({
      profileId: PROFILE_ID,
      name: 'Marco',
      avatarUrl: '',
      preferencesJson: INITIAL_BLOB,
    });
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('keeps the subtitle size when the plugin write lands after it', async () => {
    let prefs!: TestRenderer.ReactTestRenderer;
    act(() => {
      prefs = TestRenderer.create(<PreferencesPage />);
    });
    press(prefs, SIZE_ROW); // ← debounced: it goes out 700 ms later
    act(() => {
      jest.advanceTimersByTime(700);
    });
    await drainOne();
    expect(mockWrites).toHaveLength(1);
    // Back before the RPC answered: the page is gone, the write is still in
    // flight, and the plugin page is built on the profile as it is.
    act(() => {
      prefs.unmount();
    });
    let plugin!: TestRenderer.ReactTestRenderer;
    act(() => {
      plugin = TestRenderer.create(<PluginPage plugin={PLUGIN} />);
    });
    press(plugin, HOME_ROW);
    await drain();
    act(() => {
      plugin.unmount();
    });

    expect(mockWrites).toHaveLength(2);
    expect(parsePluginPrefs(mockStored).hidden.has('p1')).toBe(true);
    expect(parseSubtitleStyle(mockStored, DEVICE).fontSize).toBe(34);
  });

  it('keeps the plugin choice when the settings page opens over a write in flight', async () => {
    let plugin!: TestRenderer.ReactTestRenderer;
    act(() => {
      plugin = TestRenderer.create(<PluginPage plugin={PLUGIN} />);
    });
    press(plugin, HOME_ROW);
    await drainOne();
    expect(mockWrites).toHaveLength(1);
    // The settings page opens while that RPC is unanswered: its blob is the
    // profile's, which does not have the plugin choice yet.
    let prefs!: TestRenderer.ReactTestRenderer;
    act(() => {
      prefs = TestRenderer.create(<PreferencesPage />);
    });
    press(prefs, SIZE_ROW);
    act(() => {
      jest.advanceTimersByTime(700);
    });
    await drain();
    act(() => {
      plugin.unmount();
      prefs.unmount();
    });

    expect(mockWrites).toHaveLength(2);
    expect(parsePluginPrefs(mockStored).hidden.has('p1')).toBe(true);
    expect(parseSubtitleStyle(mockStored, DEVICE).fontSize).toBe(34);
  });
});