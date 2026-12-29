// Two writers on one whole-blob field: the debounced subtitle style and the
// immediate "versione originale sottotitolata" toggle. SetProfilePreferences
// replaces the whole blob, so the debounced write must build on the blob the
// server holds when it goes out — not on the one captured when ← was pressed.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {ProfileResponse} from '../src/gen/auth';
import {parsePreferredLanguage} from '../src/core/language';
import {parseSubtitleStyle} from '../src/core/prefs';

const DEVICE = 'tv-1';
const PROFILE_ID = 'p-1';
const LANG_ROW = 'Preferisci la versione originale sottotitolata';

const INITIAL_BLOB = JSON.stringify({
  v: 1,
  playback: {language: 'it'},
  deviceSubtitles: {[DEVICE]: {fontSize: 24, colorArgb: 0xffffffff, bgEnabled: false, bottomPadding: 40}},
});

/** What the server holds: every write replaces the whole blob. */
let mockStored = INITIAL_BLOB;
const mockWrites: string[] = [];
/** Non-null holds the RPC in flight: a Fire TV slower than the debounce. */
let mockGate: Promise<void> | null = null;

const mockSetPreferences = jest.fn(async (profileId: string, json: string) => {
  if (mockGate) {
    await mockGate;
  }
  mockWrites.push(json);
  mockStored = json;
  return ProfileResponse.fromPartial({profileId, preferencesJson: json});
});

jest.mock('../src/core/api', () => ({
  mycelium: {setProfilePreferences: (id: string, json: string) => mockSetPreferences(id, json)},
}));

let mockProfile: ProfileResponse | null = ProfileResponse.fromPartial({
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
      mockProfile = {...(mockProfile as ProfileResponse), ...p};
    },
  }),
}));

import {PreferencesPage} from '../src/settings/PreferencesPage';

/** Let every pending promise of a write settle. */
async function flush() {
  await act(async () => {
    for (let i = 0; i < 20; i++) {
      await Promise.resolve();
    }
  });
}

function press(r: TestRenderer.ReactTestRenderer, label: string) {
  const n = r.root.findByProps({accessibilityLabel: label});
  act(() => {
    n.props.onPress();
  });
}

/** The texts a row shows, its value included. */
function rowText(r: TestRenderer.ReactTestRenderer, label: string): string {
  const out: string[] = [];
  const walk = (i: TestRenderer.ReactTestInstance) => {
    i.children.forEach(c => {
      if (typeof c === 'string') {
        out.push(c);
      } else {
        walk(c);
      }
    });
  };
  walk(r.root.findByProps({accessibilityLabel: label}));
  return out.join(' ');
}

describe('preferences: the debounced and the immediate blob write', () => {
  beforeEach(() => {
    mockWrites.length = 0;
    mockStored = INITIAL_BLOB;
    mockGate = null;
    mockProfile = ProfileResponse.fromPartial({
      profileId: PROFILE_ID,
      name: 'Marco',
      avatarUrl: '',
      preferencesJson: INITIAL_BLOB,
    });
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('salva la sigla e il prossimo episodio, ognuno senza toccare il resto', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<PreferencesPage />);
    });
    expect(rowText(r, 'Salta la sigla da solo')).toContain('No');
    expect(rowText(r, 'Prossimo episodio')).toContain('Automatico');
    press(r, 'Salta la sigla da solo');
    press(r, 'Salta la sigla da solo');
    press(r, 'Prossimo episodio');
    expect(rowText(r, 'Salta la sigla da solo')).toContain('Dopo 3 secondi');
    act(() => {
      jest.advanceTimersByTime(700);
    });
    await flush();
    expect(JSON.parse(mockStored)).toEqual({
      ...JSON.parse(INITIAL_BLOB),
      autoplay: {skipIntroSec: 3, nextEpisodeSec: 5},
    });
    act(() => {
      r.unmount();
    });
  });

  it('keeps the language choice when the debounced subtitle write lands', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<PreferencesPage />);
    });
    press(r, 'Dimensione'); // debounced: saves 700 ms later
    press(r, LANG_ROW); // immediate
    await flush();
    expect(mockWrites).toHaveLength(1);
    expect(parsePreferredLanguage(mockStored)).toBe('original');

    act(() => {
      jest.advanceTimersByTime(700);
    });
    await flush();
    expect(mockWrites).toHaveLength(2);
    // The language block survives the second, debounced write…
    expect(parsePreferredLanguage(mockStored)).toBe('original');
    // …and so does the subtitle size it was built for.
    expect(parseSubtitleStyle(mockStored, DEVICE).fontSize).toBe(26);
  });

  it('reopening the page reads the choice back', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<PreferencesPage />);
    });
    press(r, 'Dimensione');
    press(r, LANG_ROW);
    await flush();
    act(() => {
      jest.advanceTimersByTime(700);
    });
    await flush();
    expect(rowText(r, LANG_ROW)).toContain('Sì');
    act(() => {
      r.unmount();
    });
    act(() => {
      r = TestRenderer.create(<PreferencesPage />);
    });
    expect(rowText(r, LANG_ROW)).toContain('Sì');
  });

  it('waits for a language write still in flight instead of racing it', async () => {
    let release!: () => void;
    mockGate = new Promise<void>(res => {
      release = res;
    });
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<PreferencesPage />);
    });
    press(r, 'Dimensione');
    press(r, LANG_ROW); // its RPC is stuck
    act(() => {
      jest.advanceTimersByTime(700); // the debounce fires while it is stuck
    });
    await flush();
    release();
    await flush();
    expect(mockWrites).toHaveLength(2);
    expect(parsePreferredLanguage(mockStored)).toBe('original');
    expect(parseSubtitleStyle(mockStored, DEVICE).fontSize).toBe(26);
  });
});
