import {MyListStore} from '../src/core/myList';
import {MyListItem} from '../src/gen/media';

const entry = (mediaId: string, pluginId = 'pl') => MyListItem.fromPartial({pluginId, mediaId, title: mediaId});

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(res => {
    resolve = res;
  });
  return {promise, resolve};
}

function setup(initial: MyListItem[] = []) {
  let profile = 'p1';
  const api = {
    getMyList: jest.fn(async () => initial),
    setMyListItem: jest.fn(async () => ({ok: true})),
  };
  const store = new MyListStore(api, () => profile);
  return {store, api, setProfile: (p: string) => (profile = p)};
}

describe('La mia lista: un toggle durante il caricamento', () => {
  it('survives the cold-start answer that does not know about it yet', async () => {
    const {store, api} = setup([entry('a')]);
    const answer = deferred<MyListItem[]>();
    api.getMyList.mockReturnValueOnce(answer.promise);
    const loading = store.refresh();
    expect(await store.toggle(entry('b'))).toBe(true);
    expect(store.snapshot().items.map(i => i.mediaId)).toEqual(['b']);
    answer.resolve([entry('a')]);
    await loading;
    expect(store.contains('pl', 'b')).toBe(true);
    expect(store.snapshot().items.map(i => i.mediaId)).toEqual(['b', 'a']);
  });

  it("doesn't bring back what was removed while the list was reloading", async () => {
    const {store, api} = setup([entry('a'), entry('b')]);
    await store.refresh();
    const answer = deferred<MyListItem[]>();
    api.getMyList.mockReturnValueOnce(answer.promise);
    const loading = store.refresh();
    expect(await store.toggle(entry('a'))).toBe(false);
    // The reload was read before the removal: it still has 'a'.
    answer.resolve([entry('a'), entry('b')]);
    await loading;
    expect(store.snapshot().items.map(i => i.mediaId)).toEqual(['b']);
  });

  it('stops applying a change the answer already has', async () => {
    const {store, api} = setup();
    const first = deferred<MyListItem[]>();
    const second = deferred<MyListItem[]>();
    api.getMyList.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const loading = store.refresh();
    expect(await store.toggle(entry('b'))).toBe(true);
    first.resolve([entry('b'), entry('a')]);
    await loading;
    expect(store.snapshot().items.map(i => i.mediaId)).toEqual(['b', 'a']);
    // Nothing is held back any more: another device's list is the truth.
    second.resolve([entry('a')]);
    await store.refresh();
    expect(store.snapshot().items.map(i => i.mediaId)).toEqual(['a']);
  });

  it("keeps another profile's pending toggle out of the new profile's list", async () => {
    const {store, api, setProfile} = setup();
    const first = deferred<MyListItem[]>();
    const second = deferred<MyListItem[]>();
    api.getMyList.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const loading = store.refresh();
    expect(await store.toggle(entry('b'))).toBe(true);
    setProfile('p2');
    first.resolve([entry('old')]);
    await loading;
    expect(store.snapshot().items).toEqual([]);
    second.resolve([entry('new')]);
    await store.refresh();
    expect(store.snapshot().items.map(i => i.mediaId)).toEqual(['new']);
  });
});