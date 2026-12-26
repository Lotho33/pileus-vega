// Regressione (audit): Impostazioni › Plugin con ListPlugins che fallisce su
// cache fredda era un vicolo cieo — né righe né pulsante, solo il Note
// d'errore. `focusToken` valeva `(list ? 1 : 0) + focusToken`, cioè 0, perché
// `list` resta null: il D-pad non entrava nella pagina e non c'era nulla da
// premere per ritentare, se non uscire e rientrare (che fallisce di nuovo).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {ReactTestInstance, ReactTestRenderer} from 'react-test-renderer';
import {PluginInfo} from '../src/gen/media';

const mockAims: (string | null)[] = [];
jest.mock('../src/core/focus', () => {
  const actual = jest.requireActual('../src/core/focus');
  return {
    __esModule: true,
    ...actual,
    focusSoon: (get: () => unknown) => {
      const record = () => {
        const t = get() as {props?: {accessibilityLabel?: string}} | null;
        mockAims.push(t?.props?.accessibilityLabel ?? null);
      };
      const first = setTimeout(record, 0);
      const again = setTimeout(record, 60);
      return () => {
        clearTimeout(first);
        clearTimeout(again);
      };
    },
  };
});

const pending: Array<{resolve: (v: PluginInfo[]) => void; reject: (e: unknown) => void}> = [];
const mockListPlugins = jest.fn(
  () =>
    new Promise<PluginInfo[]>((resolve, reject) => {
      pending.push({resolve, reject});
    }),
);
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {
    listPlugins: () => mockListPlugins(),
    setProfilePreferences: jest.fn(async () => ({})),
  },
}));
jest.mock('../src/state/auth', () => ({
  __esModule: true,
  useAuth: () => ({
    profile: {profileId: 'p1', name: 'Uno', preferencesJson: ''},
    updateProfile: jest.fn(),
  }),
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
jest.mock('@amazon-devices/react-native-svg', () => ({SvgXml: () => null}));
// Lo spinner è un Animated.loop con timer veri: qui basta il suo rótulo.
jest.mock('../src/components/Spinner', () => ({
  __esModule: true,
  Spinner: () => require('react').createElement(require('react-native').View, {accessibilityLabel: 'Caricamento'}),
}));
jest.mock('../src/components/Motion', () => {
  const R = require('react');
  return {
    FocusTint: () => null,
    useFocusScale: () => 1,
    PAGE_IN_MS: 0,
    PopIn: ({children}: {children: React.ReactNode}) => children,
    FadeIn: ({children}: {children: React.ReactNode}) => R.createElement(R.Fragment, null, children),
  };
});
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const R = require('react');
  return new Proxy(actual, {
    get: (t, k) =>
      k === 'TVFocusGuideView'
        ? (p: object) => R.createElement(actual.View, p)
        : k === 'useKeplerBackHandler'
        ? () => ({addEventListener: () => ({remove: () => {}}), removeEventListener: () => {}})
        : t[k],
  });
});

import {PluginsPage} from '../src/settings/PluginsPage';

/** I controlli premibili con il telecomando. */
function labels(t: ReactTestRenderer): string[] {
  return t.root
    .findAll(
      (n: ReactTestInstance) => typeof n.props.onPress === 'function' && typeof n.props.accessibilityLabel === 'string',
    )
    .map(n => n.props.accessibilityLabel as string);
}

function caption(t: ReactTestRenderer): string {
  const out: string[] = [];
  const walk = (i: ReactTestInstance) => {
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

describe('Impostazioni › Plugin con ListPlugins che fallisce', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockListPlugins.mockClear();
    pending.length = 0;
    mockAims.length = 0;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('c’è un «Riprova» premibile e prende il focus', async () => {
    let t!: ReactTestRenderer;
    act(() => {
      t = TestRenderer.create(<PluginsPage onOpen={() => {}} />);
    });
    await act(async () => {
      pending[0].reject(new Error('unreachable'));
      await jest.advanceTimersByTimeAsync(20000);
    });
    // Il re-render con il pulsante è flushato all'uscita di act: lascia
    // girare i timer che l'effetto nuovo ha armato.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(20000);
    });

    expect(caption(t)).toContain('unreachable');
    expect(labels(t)).toContain('Riprova');
    expect(mockAims).toContain('Riprova');

    act(() => t.unmount());
  });

  it('premere «Riprova» riscarica la lista', async () => {
    let t!: ReactTestRenderer;
    act(() => {
      t = TestRenderer.create(<PluginsPage onOpen={() => {}} />);
    });
    await act(async () => {
      pending[0].reject(new Error('unreachable'));
      await jest.advanceTimersByTimeAsync(200);
    });
    const node = t.root.findAll(
      (n: ReactTestInstance) => n.props.accessibilityLabel === 'Riprova' && typeof n.props.onPress === 'function',
    )[0];
    act(() => node.props.onPress());
    expect(mockListPlugins).toHaveBeenCalledTimes(2);
    act(() => t.unmount());
  });
});
