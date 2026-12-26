// Cambio di "Solo le mie" con la prima GetCalendar ancora in volo: il server
// può rispondere prima alla seconda e poi alla prima. `load` senza guardia di
// sequenza scrive `data` di chiunque risponda per ultimo, quindi l'elenco
// completo del filtro vecchio finisce a schermo sotto il chip nuovo acceso.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {CalendarEntry, CalendarResponse, CatalogItem} from '../src/gen/media';

const mockGetCalendar = jest.fn();
// "Solo le mie" è ricordato per profilo: un profilo nuovo per test, o il
// filtro premuto in un test decide da dove parte il successivo.
let mockProfileId = 'prof-1';
let profileSeq = 0;
jest.mock('../src/core/api', () => ({
  mycelium: {
    get creds() {
      return {profileId: mockProfileId};
    },
    getCalendar: (from: string, to: string, followedOnly: boolean) => mockGetCalendar(from, to, followedOnly),
  },
}));
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  // Un Proxy, non uno spread: gli export del modulo sono getter pigri.
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});
// Il chip acceso ci mette l'icona "check": la si legge dal suo xml.
jest.mock('@amazon-devices/react-native-svg', () => ({
  SvgXml: (p: {xml: string}) => require('react').createElement('svg-xml', p),
}));

import {CalendarScreen} from '../src/home/CalendarScreen';
import {computeLayout} from '../src/home/layout';
import type {CardModel} from '../src/home/model';

/** La richiesta di GetCalendar in volo, da risolvere a mano. */
type InFlight = {followed: boolean; resolve: (r: CalendarResponse) => void};
let inFlight: InFlight[] = [];

/** Un calendario: due uscite di `pluginId` "p", con titoli da riconoscere. */
function calendar(prefix: number): CalendarResponse {
  const today = new Date();
  const at = (day: number) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() + day, 20, 0).toISOString();
  const entry = (id: string, title: string, day: number) =>
    CalendarEntry.fromPartial({
      pluginId: 'p',
      releaseAt: at(day),
      allDay: false,
      available: true,
      followed: false,
      item: CatalogItem.fromPartial({
        id,
        title,
        posterUrl: `https://img.test/${id}.jpg`,
        mediaType: 'movie',
        extra: {},
      }),
    });
  return {
    entries: [entry(`a${prefix}`, `Titolo ${prefix}00`, 0), entry(`b${prefix}`, `Titolo ${prefix}01`, 1)],
    failedPlugins: [],
  } as CalendarResponse;
}

const ALL = calendar(2); // il calendario completo (filtro "Tutti")
const MINE = calendar(1); // solo le mie

function screen() {
  return (
    <CalendarScreen
      L={computeLayout(1920, 1080)}
      covered={false}
      pluginNames={{p: 'Plugin'}}
      pluginOrder={['p']}
      hiddenPlugins={new Set<string>()}
      onClose={() => {}}
      onOpenItem={(_c: CardModel) => {}}
      onNotice={() => {}}
    />
  );
}

const chip = (r: TestRenderer.ReactTestRenderer) =>
  r.root.findAll(n => n.props.accessibilityLabel === 'Solo le mie' && typeof n.props.onPress === 'function');

/** Il chip "Solo le mie": premerlo cambia il filtro e richiama il caricamento. */
function pressMine(r: TestRenderer.ReactTestRenderer) {
  expect(chip(r).length).toBe(1);
  act(() => chip(r)[0].props.onPress());
}

/** Il chip è acceso: dentro c'è l'icona "check". */
function mineSelected(r: TestRenderer.ReactTestRenderer) {
  return chip(r)[0]
    .findAll(n => typeof n.props.xml === 'string')
    .map(n => String(n.props.xml))
    .some(xml => xml.includes('M9 16.17'));
}

/** I titoli delle righe a schermo, uno per titolo distinto. */
const titles = (r: TestRenderer.ReactTestRenderer) =>
  Array.from(
    new Set(
      r.root
        .findAll(n => /^Titolo \d{3}$/.test(String(n.props.accessibilityLabel ?? '')))
        .map(n => String(n.props.accessibilityLabel)),
    ),
  );

describe('calendario: due GetCalendar in volo, filtro cambiato', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;
  beforeEach(() => {
    jest.useFakeTimers();
    inFlight = [];
    mockGetCalendar.mockReset();
    mockGetCalendar.mockImplementation((_from: string, _to: string, followed: boolean) => {
      let resolve!: (v: CalendarResponse) => void;
      const p = new Promise<CalendarResponse>(res => {
        resolve = res;
      });
      inFlight.push({followed, resolve});
      return p;
    });
    mockProfileId = `prof-${++profileSeq}`;
  });
  afterEach(async () => {
    await act(async () => r?.unmount());
    r = null;
    jest.useRealTimers();
  });

  it('la risposta del filtro vecchio non finisce sotto il chip nuovo', async () => {
    let rr!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      rr = TestRenderer.create(screen());
    });
    r = rr;
    // La prima richiesta (filtro vecchio) è ancora aperta.
    expect(inFlight.length).toBe(1);
    expect(inFlight[0].followed).toBe(false);

    await act(async () => pressMine(rr));
    expect(inFlight.length).toBe(2);
    expect(inFlight[1].followed).toBe(true);
    expect(mineSelected(rr)).toBe(true);

    // Il server risponde alla seconda e poi alla prima.
    await act(async () => {
      inFlight[1].resolve(MINE);
    });
    expect(titles(rr)).toEqual(['Titolo 100', 'Titolo 101']);
    await act(async () => {
      inFlight[0].resolve(ALL);
    });
    // Il chip resta acceso e le righe sono quelle del filtro nuovo.
    expect(mineSelected(rr)).toBe(true);
    expect(titles(rr)).toEqual(['Titolo 100', 'Titolo 101']);
  });

  it('una richiesta sola a volta: il calendario segue il filtro come prima', async () => {
    let rr!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      rr = TestRenderer.create(screen());
    });
    r = rr;
    // Nessuna sovrapposizione: la prima richiesta chiude prima del cambio.
    await act(async () => {
      inFlight[0].resolve(ALL);
    });
    expect(mineSelected(rr)).toBe(false);
    expect(titles(rr)).toEqual(['Titolo 200', 'Titolo 201']);
    await act(async () => pressMine(rr));
    expect(inFlight[1].followed).toBe(true);
    await act(async () => {
      inFlight[1].resolve(MINE);
    });
    expect(mineSelected(rr)).toBe(true);
    expect(titles(rr)).toEqual(['Titolo 100', 'Titolo 101']);
  });
});