// Il calendario delle uscite: 14 giorni con tutte le uscite dei plugin,
// facilmente 200+ righe, ognuna con la sua immagine. Una ScrollView le monta
// tutte al primo render (200 viste native e 200 richieste al proxy immagini
// su una Fire Stick); una lista virtualizzata ne monta solo la finestra a
// schermo.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {CalendarEntry, CatalogItem} from '../src/gen/media';

const DAYS = 14;
const PER_DAY = 15;

const mockCalendar = jest.fn(
  async (
    _from: string,
    _to: string,
    _followedOnly: boolean,
  ): Promise<{entries: CalendarEntry[]; failedPlugins: string[]}> => ({entries: [], failedPlugins: []}),
);
jest.mock('../src/core/api', () => ({
  mycelium: {
    creds: {profileId: 'prof-1'},
    getCalendar: (from: string, to: string, followedOnly: boolean) => mockCalendar(from, to, followedOnly),
  },
}));
const mockBacks: Array<() => boolean> = [];
// react-native è questo modulo sotto jest (moduleNameMapper): tenerlo intero,
// cambiano solo i hook TV.
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  // Un Proxy, non uno spread: gli export del modulo sono getter pigri.
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({
      addEventListener: (_: string, fn: () => boolean) => {
        mockBacks.push(fn);
        return {remove: () => mockBacks.splice(mockBacks.indexOf(fn), 1)};
      },
    }),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {CalendarScreen} from '../src/home/CalendarScreen';
import {computeLayout} from '../src/home/layout';
import type {CardModel} from '../src/home/model';

/** DAYS giorni, PER_DAY uscite l'uno: 210 righe come su una Fire Stick. */
function calendar(): {entries: CalendarEntry[]; failedPlugins: string[]} {
  const entries: CalendarEntry[] = [];
  const today = new Date();
  for (let d = 0; d < DAYS; d++) {
    for (let i = 0; i < PER_DAY; i++) {
      const n = d * PER_DAY + i;
      entries.push(
        CalendarEntry.fromPartial({
          pluginId: 'p',
          releaseAt: new Date(today.getFullYear(), today.getMonth(), today.getDate() + d, 20, 0).toISOString(),
          allDay: false,
          available: true,
          seriesId: '',
          followed: false,
          item: CatalogItem.fromPartial({
            id: `i${n}`,
            title: `Titolo ${String(n).padStart(3, '0')}`,
            posterUrl: `https://img.test/p${n}.jpg`,
            mediaType: 'movie',
            extra: {},
          }),
        }),
      );
    }
  }
  return {entries, failedPlugins: []};
}

/**
 * Quante righe sono davvero nell'albero: una per `accessibilityLabel` di
 * Pressable. Non `toJSON()`: il prop `data` della lista ci mette dentro tutti
 * i titoli, montati o no.
 */
function mountedRows(r: TestRenderer.ReactTestRenderer): number {
  const labels = r.root
    .findAll(n => /^Titolo \d{3}$/.test(String(n.props.accessibilityLabel ?? '')))
    .map(n => String(n.props.accessibilityLabel));
  return new Set(labels).size;
}

function screen(onOpenItem: (card: CardModel) => void) {
  return (
    <CalendarScreen
      L={computeLayout(1920, 1080)}
      covered={false}
      pluginNames={{p: 'Plugin'}}
      pluginOrder={['p']}
      hiddenPlugins={new Set<string>()}
      onClose={() => {}}
      onOpenItem={onOpenItem}
      onNotice={() => {}}
    />
  );
}

describe('calendario: niente righe montate in più', () => {
  let r: TestRenderer.ReactTestRenderer | null = null;
  beforeEach(() => {
    jest.useFakeTimers();
    mockCalendar.mockResolvedValue(calendar());
  });
  afterEach(async () => {
    await act(async () => r?.unmount());
    r = null;
    jest.useRealTimers();
  });

  it('monta solo la finestra a schermo, non i 210 giorni interi', async () => {
    let rr!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      rr = TestRenderer.create(screen(() => {}));
    });
    r = rr;
    expect(mountedRows(rr)).toBeGreaterThan(0);
    expect(mountedRows(rr)).toBeLessThan(30);
  });

  it('le uscite ci sono ancora e una riga apre il titolo', async () => {
    const opened: CardModel[] = [];
    let rr!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      rr = TestRenderer.create(screen(card => opened.push(card)));
    });
    r = rr;
    const json = JSON.stringify(rr.toJSON());
    // Il primo giorno e la sua prima riga, con l'ora annunciata.
    expect(json).toContain('Oggi');
    expect(json).toContain('Titolo 000');
    expect(json).toContain('20:00');
    const row = rr.root.findAll(
      n => n.props.accessibilityLabel === 'Titolo 000' && typeof n.props.onPress === 'function',
    );
    expect(row.length).toBe(1);
    act(() => row[0].props.onPress());
    expect(opened.map(c => c.open.mediaId)).toEqual(['i0']);
  });
});
