// is_live has one reading: a plugin's map<string,string> carries the text
// "true" as much as "1", and the calendar's row must call an event live
// exactly as the home's card and the event's popup do.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockGetCalendar = jest.fn();
jest.mock('../src/core/api', () => ({
  mycelium: {
    creds: {profileId: 'p1'},
    getCalendar: (from: string, to: string, followedOnly: boolean) =>
      mockGetCalendar(from, to, followedOnly),
  },
}));
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  // A Proxy, not a spread: the module's exports are lazy getters.
  const over: Record<string, unknown> = {
    TVFocusGuideView: (p: object) => require('react').createElement(actual.View, p),
    useTVEventHandler: () => {},
    useKeplerBackHandler: () => ({addEventListener: () => ({remove: () => {}})}),
  };
  return new Proxy(actual, {get: (t, k) => (typeof k === 'string' && k in over ? over[k] : t[k])});
});

import {calendarLiveNow} from '../src/core/calendar';
import {CalendarScreen} from '../src/home/CalendarScreen';
import {catalogCard} from '../src/home/model';
import {isLiveNow} from '../src/details/live';
import {CalendarEntry, CatalogItem} from '../src/gen/media';
import type {CalendarResponse} from '../src/gen/media';
import type {HomeLayout} from '../src/home/layout';

const liveEntry = (isLive: string | undefined, available: boolean): CalendarEntry =>
  CalendarEntry.fromPartial({
    pluginId: 'p',
    releaseAt: '2026-11-26T20:00:00Z',
    available,
    item: CatalogItem.fromPartial({
      id: 'e',
      title: 'Titolo',
      mediaType: 'live',
      posterUrl: 'poster',
      extra: {competition: 'Serie A', ...(isLive === undefined ? {} : {is_live: isLive})},
    }),
  });

describe('is_live is read the same way everywhere', () => {
  it('the calendar calls it live on "true" too', () => {
    const e = liveEntry('true', true);
    expect(isLiveNow(e.item?.extra)).toBe(true);
    expect(calendarLiveNow(e)).toBe(true);
    expect(catalogCard('p', e.item as CatalogItem, 'live').badge).toBe('LIVE');
  });

  it('still on "1", and not on "0"', () => {
    expect(calendarLiveNow(liveEntry('1', true))).toBe(true);
    expect(calendarLiveNow(liveEntry('0', true))).toBe(false);
    expect(calendarLiveNow(liveEntry(undefined, true))).toBe(false);
  });

  it('the row says "In diretta" whether or not the catalog has it', async () => {
    const row = async (available: boolean) => {
      mockGetCalendar.mockResolvedValue({
        entries: [liveEntry('true', available)],
        failedPlugins: [],
      } as unknown as CalendarResponse);
      let r!: TestRenderer.ReactTestRenderer;
      await act(async () => {
        r = TestRenderer.create(
          <CalendarScreen
            L={{W: 1920, H: 1080} as HomeLayout}
            covered={false}
            pluginNames={{p: 'Plugin'}}
            pluginOrder={['p']}
            hiddenPlugins={new Set<string>()}
            onClose={() => {}}
            onOpenItem={() => {}}
            onNotice={() => {}}
          />,
        );
      });
      // The filters come from AsyncStorage and the RPC resolves after the
      // first render: flush both before reading the tree.
      await act(async () => {});
      return JSON.stringify(r.toJSON());
    };
    expect(await row(true)).toContain('In diretta');
    expect(await row(false)).toContain('In diretta');
    expect(await row(false)).not.toContain('Previsto');
  });
});