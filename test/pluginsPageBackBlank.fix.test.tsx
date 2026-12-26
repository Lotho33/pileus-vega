// Regressione: tornando indietro da un plugin (Impostazioni › Plugin › …), la
// lista si svuotava e ricominciava da zero. PluginsPage si rimontava con
// `list = null`, quindi allo schermo c'era solo lo Spinner e nessuna riga
// focusabile dentro il TVFocusGuideView che tiene il focus: con il server lento
// il telecomando non produceva niente per tutto il tempo dell'RPC.
import React from 'react';
import {act, create} from 'react-test-renderer';
import type {ReactTestInstance, ReactTestRenderer} from 'react-test-renderer';
import {CatalogDef, PluginInfo} from '../src/gen/media';

/** Le risposte di ListPlugins ancora da dare: la latenza del server è l'oggetto del test. */
const answers: Array<(v: PluginInfo[]) => void> = [];
const mockListPlugins = jest.fn(
  () =>
    new Promise<PluginInfo[]>(resolve => {
      answers.push(resolve);
    }),
);

jest.mock('../src/core/api', () => ({
  mycelium: {
    origin: 'http://settings.test',
    listPlugins: () => mockListPlugins(),
    getPluginSettings: jest.fn(async () => []),
    setProfilePreferences: jest.fn(async () => ({})),
  },
}));
jest.mock('../src/state/auth', () => ({
  useAuth: () => ({
    profile: {profileId: 'p1', name: 'Uno', preferencesJson: ''},
    session: {serverInput: 'srv'},
    updateProfile: jest.fn(),
    changeServer: jest.fn(),
  }),
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
jest.mock('@amazon-devices/react-native-svg', () => ({SvgXml: () => null}));
// Lo spinner è un Animated.loop con timer veri: qui basta il suo rótulo.
jest.mock('../src/components/Spinner', () => {
  const R = require('react');
  const {View} = require('react-native');
  return {Spinner: () => R.createElement(View, {accessibilityLabel: 'Caricamento'})};
});
// Il sipario e la scorrata delle pagine sono Animated: qui non c'è niente da
// guidare, e il FadeIn resta keyed come il vero (è la chiave a rimontare).
jest.mock('../src/components/Motion', () => {
  const R = require('react');
  return {
    FOCUS_MS: 150,
    PAGE_IN_MS: 240,
    useFocusScale: () => 1,
    FocusTint: () => null,
    useInOut: () => ({interpolate: () => 0}),
    useLinger: (on: boolean) => on,
    useCurtain: () => ({close: (done: () => void) => done(), curtain: null, dip: () => {}}),
    Presence: ({children}: {children: React.ReactNode}) => children,
    FadeIn: ({children}: {children: React.ReactNode}) => R.createElement(R.Fragment, null, children),
    PopIn: ({children}: {children: React.ReactNode}) => children,
    FadeAway: ({children}: {children: React.ReactNode}) => children,
    usePresenceLeaving: () => false,
  };
});
const backListeners: Array<() => boolean> = [];
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  const R = require('react');
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: Record<string, unknown>) => R.createElement(actual.View, p),
    useKeplerBackHandler: () => ({
      addEventListener: (_name: string, fn: () => boolean) => {
        backListeners.push(fn);
        return {remove: () => {}};
      },
      exitApp: () => {},
    }),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {SettingsScreen} from '../src/screens/SettingsScreen';

function plugin(id: string, name: string): PluginInfo {
  return PluginInfo.fromPartial({
    pluginId: id,
    name,
    version: '1.0',
    isReady: true,
    capabilities: [],
    catalogs: [CatalogDef.fromPartial({id: `${id}-a`, name: 'Novità'})],
    statusLabel: '',
    statusDetail: '',
    needsConfig: false,
    reachable: true,
    lastOkUnix: 0,
  });
}

const PLUGINS = [plugin('p1', 'Plugin Uno'), plugin('p2', 'Plugin Due')];

/** Le righe della lista che il telecomando può premere. */
function rows(tree: ReactTestRenderer): string[] {
  return tree.root
    .findAll(
      (n: ReactTestInstance) => typeof n.props.onPress === 'function' && typeof n.props.accessibilityLabel === 'string',
    )
    .map(n => n.props.accessibilityLabel as string);
}

/** Tutto quello che lo schermo dichiara al telecomando, righe comprese. */
function labels(tree: ReactTestRenderer): string[] {
  return tree.root
    .findAll((n: ReactTestInstance) => typeof n.props.accessibilityLabel === 'string')
    .map(n => n.props.accessibilityLabel as string);
}

function press(tree: ReactTestRenderer, label: string) {
  const found = tree.root.findAll(
    (n: ReactTestInstance) => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function',
  );
  expect(found.length).toBe(1);
  act(() => found[0].props.onPress());
}

/** Back: il listener più recente (LIFO), come il motore nativo. */
function back() {
  act(() => {
    for (const fn of [...backListeners].reverse()) {
      if (fn() === true) {
        break;
      }
    }
  });
}

async function settlePlugins(v: PluginInfo[]) {
  const answer = answers.shift();
  expect(answer).toBeDefined();
  await act(async () => {
    answer!(v);
  });
}

test('tornando indietro da un plugin la lista resta a schermo (e focusabile)', async () => {
  let tree: ReactTestRenderer;
  act(() => {
    tree = create(<SettingsScreen onClose={() => {}} onPlay={() => {}} />);
  });

  // Impostazioni › Plugin: prima della risposta non c'è nessuna riga.
  press(tree!, 'Plugin');
  expect(rows(tree!)).toEqual([]);
  expect(labels(tree!)).toContain('Caricamento');
  await settlePlugins(PLUGINS);
  expect(rows(tree!)).toContain('Plugin Uno');
  expect(rows(tree!)).toContain('Plugin Due');
  expect(mockListPlugins).toHaveBeenCalledTimes(1);

  // Entro in un plugin.
  press(tree!, 'Plugin Uno');
  expect(rows(tree!)).toContain('Mostra nella home');

  // ⬅ Indietro: la lista si ricarica (aggiornamento legittimo)…
  back();
  expect(mockListPlugins).toHaveBeenCalledTimes(2);

  // …ma con l'RPC in volo la lista letta non deve sparire: resta a schermo,
  // con una riga focusabile per il telecomando.
  expect(rows(tree!)).toContain('Plugin Uno');
  expect(rows(tree!)).toContain('Plugin Due');
  expect(labels(tree!)).not.toContain('Caricamento');

  // E la risposta nuova arriva senza perdere le righe.
  await settlePlugins(PLUGINS);
  expect(rows(tree!)).toContain('Plugin Uno');
});
