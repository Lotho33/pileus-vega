// Regression: a GetMyList that fails for a temporary reason (the server is
// still booting, the network is down) must not leave "La mia lista" empty for
// the whole session without a word: the store says it failed, the page shows
// the failure with a Riprova, and opening the page loads again.

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {GrpcError, GrpcStatus} from '../src/core/grpcWeb';
import {MyListStore, MyListSnapshot} from '../src/core/myList';
import {MyListItem} from '../src/gen/media';

const entry = (mediaId: string, title = mediaId) => MyListItem.fromPartial({pluginId: 'pl', mediaId, title});

const mockCreds: {profileId: string} = {profileId: ''};
const mockGetMyList = jest.fn(async (_pluginId?: string): Promise<MyListItem[]> => []);
const mockSetMyListItem = jest.fn(async (_item: MyListItem, _inList: boolean) => ({}));
jest.mock('../src/core/api', () => ({
  mycelium: {
    // Read on access: the store is built when this module is imported, i.e.
    // before the consts above are initialised.
    get creds() {
      return mockCreds;
    },
    getMyList: (pluginId?: string) => mockGetMyList(pluginId),
    setMyListItem: (item: MyListItem, inList: boolean) => mockSetMyListItem(item, inList),
  },
}));
const mockBacks: Array<() => boolean> = [];
// react-native is this module under jest (moduleNameMapper): keep it whole,
// only the TV hooks change.
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  // A Proxy, not a spread: the module's exports are lazy getters.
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

import {MyListScreen} from '../src/home/MyListScreen';
import {computeLayout} from '../src/home/layout';
import {applyLowPower} from '../src/core/lowPower';
import {myList} from '../src/core/myList';

function storeSetup(initial: MyListItem[] = []) {
  let profile = 'p1';
  const api = {
    getMyList: jest.fn(async () => initial),
    setMyListItem: jest.fn(async () => ({})),
  };
  return {store: new MyListStore(api, () => profile), api};
}

describe('La mia lista store: un caricamento che fallisce', () => {
  it('dice che ha fallito invece di lasciare la lista vuota in silenzio', async () => {
    const {store, api} = storeSetup();
    const notified: MyListSnapshot[] = [];
    store.subscribe(() => notified.push(store.snapshot()));
    api.getMyList.mockRejectedValueOnce(new GrpcError(GrpcStatus.UNAVAILABLE, 'server in boot'));
    await store.refresh();
    // One notification: whoever is on screen learns about the failure.
    expect(notified.length).toBe(1);
    expect(store.snapshot().failed).toBe(true);
    // The feature stays on: the server may answer later.
    expect(store.snapshot().supported).toBe(true);
    // The server comes back: the next load fills the list and clears it.
    api.getMyList.mockResolvedValueOnce([entry('a')]);
    await store.refresh();
    expect(store.snapshot()).toEqual({items: [entry('a')], supported: true, failed: false});
  });

  it('un server senza la funzione non è un errore', async () => {
    const {store, api} = storeSetup();
    api.getMyList.mockRejectedValueOnce(new GrpcError(GrpcStatus.UNIMPLEMENTED, 'no'));
    await store.refresh();
    expect(store.snapshot().supported).toBe(false);
    expect(store.snapshot().failed).toBe(false);
  });
});

describe('La mia lista page: cosa vede chi la apre', () => {
  // The store is app-wide: give it a known state before every case.
  const cleanStore = async (profile: string) => {
    mockCreds.profileId = profile;
    mockGetMyList.mockResolvedValue([]);
    await act(async () => {
      await myList.refresh();
    });
  };
  // The page is unmounted between cases: a renderer left mounted reloads the
  // list when the profile changes under it.
  let mounted: TestRenderer.ReactTestRenderer | null = null;
  const render = async () => {
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(
        <MyListScreen
          L={computeLayout(1920, 1080)}
          covered={false}
          pluginNames={{pl: 'Film'}}
          pluginOrder={['pl']}
          hiddenPlugins={new Set<string>()}
          onClose={() => {}}
          onOpenItem={() => {}}
          onCardMenu={() => {}}
        />,
      );
      mounted = r;
    });
    return r;
  };
  const tree = (r: TestRenderer.ReactTestRenderer) => JSON.stringify(r.toJSON());
  const press = (r: TestRenderer.ReactTestRenderer, label: string) => {
    const b = r.root.find(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
    return act(async () => {
      b.props.onPress();
    });
  };

  beforeEach(() => {
    mockGetMyList.mockReset();
    mockGetMyList.mockResolvedValue([]);
    applyLowPower('on'); // no animation timers under jest
  });
  afterEach(async () => {
    if (mounted) {
      await act(async () => mounted?.unmount());
      mounted = null;
    }
    applyLowPower('auto');
    mockBacks.length = 0;
  });

  it('un caricamento fallito mostra un errore con Riprova, non la lista vuota', async () => {
    await cleanStore('p-down');
    mockGetMyList.mockRejectedValue(new GrpcError(GrpcStatus.UNAVAILABLE, 'server in boot'));
    const r = await render();
    // Opening the page loads again (the profile did not change).
    expect(mockGetMyList).toHaveBeenCalledTimes(2);
    const shown = tree(r);
    expect(shown).toMatch(/Non riesco a caricare/i);
    expect(shown).not.toMatch(/La tua lista è vuota/i);
    // Riprova asks again; when the server answers, the error goes away.
    mockGetMyList.mockResolvedValue([]);
    await press(r, 'Riprova');
    expect(mockGetMyList).toHaveBeenCalledTimes(3);
    const after = tree(r);
    expect(after).not.toMatch(/Non riesco a caricare/i);
    expect(after).toMatch(/La tua lista è vuota/i);
  });

  it('i titoli del server si vedono quando il caricamento riesce', async () => {
    await cleanStore('p-ok');
    mockGetMyList.mockResolvedValue([entry('m1', 'Il Signore degli Anelli')]);
    const r = await render();
    // The page loads on open (control: the empty page was given, not broken).
    expect(mockGetMyList).toHaveBeenCalledTimes(2);
    expect(tree(r)).toContain('Il Signore degli Anelli');
    expect(tree(r)).not.toMatch(/Non riesco a caricare/i);
  });
});
