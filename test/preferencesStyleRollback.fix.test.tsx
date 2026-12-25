// Regressione: lo stile dei sottotitoli è ottimistico. Se la scrittura del
// blob non arriva, la pagina mostrava il valore non salvato (riga e anteprima)
// accanto alla nota d'errore: l'utente creava di aver impostato 26 px mentre i
// sottotitoli partono a 24. La riga della lingua, sulla stessa pagina, già
// torna indietro.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {ProfileResponse} from '../src/gen/auth';
import {parseSubtitleStyle} from '../src/core/prefs';

const DEVICE = 'tv-1';
const INITIAL_BLOB = JSON.stringify({
  v: 1,
  playback: {language: 'it'},
  deviceSubtitles: {[DEVICE]: {fontSize: 24, colorArgb: 0xffffffff, bgEnabled: false, bottomPadding: 40}},
});

/** What the server holds: unchanged while every write fails. */
let mockStored = INITIAL_BLOB;
const mockSetPreferences = jest.fn(async (_id: string, _json: string) => {
  throw new Error('server unreachable');
});

jest.mock('../src/core/api', () => ({
  mycelium: {setProfilePreferences: (id: string, json: string) => mockSetPreferences(id, json)},
}));

let mockProfile: ProfileResponse | null = ProfileResponse.fromPartial({
  profileId: 'p-1',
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

const SIZE_ROW = 'Dimensione';
const LANG_ROW = 'Preferisci la versione originale sottotitolata';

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

describe('preferences: la scrittura del stile dei sottotitoli che non arriva', () => {
  beforeEach(() => {
    mockStored = INITIAL_BLOB;
    mockSetPreferences.mockClear();
    mockProfile = ProfileResponse.fromPartial({
      profileId: 'p-1',
      name: 'Marco',
      avatarUrl: '',
      preferencesJson: INITIAL_BLOB,
    });
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('una scrittura fallita rimette il valore a quello salvato', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<PreferencesPage />);
    });
    press(r, SIZE_ROW); // 24 → 26 px, salvato 700 ms dopo
    act(() => {
      jest.advanceTimersByTime(700);
    });
    await flush();
    expect(mockSetPreferences).toHaveBeenCalledTimes(1);
    // Il server tiene ancora 24 px…
    expect(parseSubtitleStyle(mockStored, DEVICE).fontSize).toBe(24);
    // …e la riga e l'anteprima non mostrano più un valore non salvato.
    expect(rowText(r, SIZE_ROW)).toContain('‹  24px  ›');

    act(() => {
      r.unmount();
    });
  });

  it('control: la riga della lingua, sulla stessa pagina, torna indietro', async () => {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(<PreferencesPage />);
    });
    press(r, LANG_ROW);
    await flush();
    expect(mockSetPreferences).toHaveBeenCalledTimes(1);
    expect(rowText(r, LANG_ROW)).toContain('No');

    act(() => {
      r.unmount();
    });
  });
});

test('un errore non toglie dallo schermo il passo successivo, che poi viene salvato', async () => {
  jest.useFakeTimers();
  let fail!: (e: Error) => void;
  mockSetPreferences.mockImplementationOnce(
    () =>
      new Promise((_, no) => {
        fail = no;
      }) as never,
  );
  mockSetPreferences.mockImplementationOnce((async (_i: string, json: string) => {
    mockStored = json;
    return {...mockProfile, preferencesJson: json};
  }) as never);
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<PreferencesPage />);
  });
  press(r, SIZE_ROW);
  act(() => {
    jest.advanceTimersByTime(700);
  });
  await flush();
  press(r, SIZE_ROW); // second step, not sent yet
  const chosen = rowText(r, SIZE_ROW);
  await act(async () => {
    fail(new Error('rete'));
  });
  await flush();
  act(() => {
    jest.advanceTimersByTime(700);
  });
  await flush();
  const shown = rowText(r, SIZE_ROW);
  const saved = parseSubtitleStyle(mockStored, DEVICE).fontSize;
  act(() => {
    r.unmount();
  });
  jest.useRealTimers();
  expect(shown).toBe(chosen);
  expect(shown).toContain(`${saved}px`);
});
