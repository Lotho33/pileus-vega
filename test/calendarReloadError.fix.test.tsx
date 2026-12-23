// Un reload che fallisce con il calendario già a schermo (cambio di "Solo le
// mie" o di plugin, server sceso o timeout): l'errore e "Riprova" devono
// restare visibili. Il ramo d'errore era gated su `!data`, quindi con una
// risposta precedente in memoria la schermata continuava a mostrare il
// calendario vecchio, senza messaggio e senza via di retry.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {CalendarEntry, CatalogItem} from '../src/gen/media';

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

import {CalendarScreen} from '../src/home/CalendarScreen';
import {computeLayout} from '../src/home/layout';
import {GrpcError, GrpcStatus} from '../src/core/grpcWeb';
import type {CardModel} from '../src/home/model';

const SERVER_DOWN = 'Server non raggiungibile. Controlla indirizzo e rete.';

function calendar(): {entries: CalendarEntry[]; failedPlugins: string[]} {
  const today = new Date();
  return {
    entries: [
      CalendarEntry.fromPartial({
        pluginId: 'p',
        releaseAt: new Date(today.getFullYear(), today.getMonth(), today.getDate(), 20, 0).toISOString(),
        allDay: false,
        available: true,
        followed: false,
        item: CatalogItem.fromPartial({
          id: 'i0',
          title: 'Titolo 000',
          posterUrl: 'https://img.test/p0.jpg',
          mediaType: 'movie',
          extra: {},
        }),
      }),
    ],
    failedPlugins: [],
  };
}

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

/** Il chip "Solo le mie": premerlo cambia il filtro e richiama il caricamento. */
function pressMine(r: TestRenderer.ReactTestRenderer) {
  const chip = r.root.findAll(
    n => n.props.accessibilityLabel === 'Solo le mie' && typeof n.props.onPress === 'function',
  );
  expect(chip.length).toBe(1);
  act(() => chip[0].props.onPress());
}

/** Il pulsante "Riprova", se è nella schermata. */
function retryButtons(r: TestRenderer.ReactTestRenderer) {
  return r.root.findAll(n => n.props.accessibilityLabel === 'Riprova' && typeof n.props.onPress === 'function');
}

/** Le righe davvero nella schermata: una per `accessibilityLabel` distinto. */
const shown = (r: TestRenderer.ReactTestRenderer) =>
  new Set(
    r.root
      .findAll(n => /^Titolo \d{3}$/.test(String(n.props.accessibilityLabel ?? '')))
      .map(n => String(n.props.accessibilityLabel)),
  ).size;

const texts = (r: TestRenderer.ReactTestRenderer) => JSON.stringify(r.toJSON());

describe('calendario: un reload che fallisce', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;
  beforeEach(() => {
    jest.useFakeTimers();
    mockGetCalendar.mockReset();
    mockGetCalendar.mockResolvedValue(calendar());
    mockProfileId = `prof-${++profileSeq}`;
  });
  afterEach(async () => {
    await act(async () => r?.unmount());
    r = null;
    jest.useRealTimers();
  });

  it('un reload fallito mostra il messaggio e Riprova, con la lista a schermo', async () => {
    mockGetCalendar
      .mockResolvedValueOnce(calendar())
      .mockRejectedValueOnce(new GrpcError(GrpcStatus.UNAVAILABLE, 'Server non raggiungibile'));
    let rr!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      rr = TestRenderer.create(screen());
    });
    r = rr;
    expect(shown(rr)).toBe(1);

    // Il server scende sul reload: la risposta buona di prima è ancora in `data`.
    await act(async () => pressMine(rr));
    expect(mockGetCalendar).toHaveBeenCalledTimes(2);
    expect(texts(rr)).toContain(SERVER_DOWN);
    expect(retryButtons(rr).length).toBe(1);
    // La lista vecchia resta sotto l errore, invece di sparire con lui.
    expect(shown(rr)).toBe(1);
  });

  it('Riprova ricarica e il calendario torna', async () => {
    mockGetCalendar
      .mockResolvedValueOnce(calendar())
      .mockRejectedValueOnce(new GrpcError(GrpcStatus.UNAVAILABLE, 'Server non raggiungibile'));
    let rr!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      rr = TestRenderer.create(screen());
    });
    r = rr;
    await act(async () => pressMine(rr));
    expect(retryButtons(rr).length).toBe(1);

    await act(async () => {
      retryButtons(rr)[0].props.onPress();
    });
    expect(texts(rr)).not.toContain(SERVER_DOWN);
    expect(retryButtons(rr).length).toBe(0);
    expect(shown(rr)).toBe(1);
  });

  it('il primo caricamento che fallisce mostra errore e Riprova come prima', async () => {
    mockGetCalendar.mockRejectedValue(new GrpcError(GrpcStatus.UNAVAILABLE, 'Server non raggiungibile'));
    let rr!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      rr = TestRenderer.create(screen());
    });
    r = rr;
    expect(texts(rr)).toContain(SERVER_DOWN);
    expect(retryButtons(rr).length).toBe(1);
    expect(shown(rr)).toBe(0);
  });
});
