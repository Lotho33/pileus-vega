import {GrpcError, GrpcStatus} from '../src/core/grpcWeb';
import {MyListStore} from '../src/core/myList';
import {MyListItem} from '../src/gen/media';

const entry = (mediaId: string, pluginId = 'pl') => MyListItem.fromPartial({pluginId, mediaId, title: mediaId});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {promise, resolve, reject};
}

function setup(initial: MyListItem[]) {
  let profile = 'p1';
  const api = {
    getMyList: jest.fn(async () => initial),
    setMyListItem: jest.fn(async () => ({ok: true})),
  };
  const store = new MyListStore(api, () => profile);
  return {store, api, setProfile: (p: string) => (profile = p)};
}

describe('La mia lista: rollback di un toggle', () => {
  it('un toggle rifiutato non cancella un altro toggle già accettato', async () => {
    const {store, api} = setup([entry('x')]);
    await store.refresh();

    const first = deferred<{ok: boolean}>();
    api.setMyListItem.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ok: true});

    const a = store.toggle(entry('a'));
    const b = store.toggle(entry('b'));
    await b;
    first.reject(new GrpcError(GrpcStatus.UNAVAILABLE, 'down'));
    expect(await a).toBeNull();

    expect(store.contains('pl', 'a')).toBe(false);
    expect(store.contains('pl', 'b')).toBe(true);
    expect(store.snapshot().items.map(i => i.mediaId)).toEqual(['b', 'x']);
  });

  it('un rimozione rifiutata riporta la voce senza rimettere in lista le altre', async () => {
    const {store, api} = setup([entry('a'), entry('b'), entry('c')]);
    await store.refresh();

    const first = deferred<{ok: boolean}>();
    api.setMyListItem.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ok: true});

    const a = store.toggle(entry('a'));
    const b = store.toggle(entry('b'));
    await b;
    first.reject(new GrpcError(GrpcStatus.UNAVAILABLE, 'down'));
    expect(await a).toBeNull();

    expect(store.contains('pl', 'a')).toBe(true);
    expect(store.contains('pl', 'b')).toBe(false);
    expect(store.snapshot().items.map(i => i.mediaId)).toEqual(['a', 'c']);
  });
});