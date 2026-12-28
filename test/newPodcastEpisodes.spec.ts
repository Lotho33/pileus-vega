// "Nuovi episodi": un episodio per podcast, al massimo tre richieste insieme,
// mezz'ora in cache, un podcast in errore non toglie gli altri.
import {BrowseResponse, CatalogItem} from '../src/gen/media';
import {PodcastNewStore} from '../src/audio/newPodcastEpisodes';

jest.mock('../src/core/api', () => ({mycelium: {}}));
const ep = (id: string, day: string) => CatalogItem.fromPartial({id, mediaType: 'podcast', extra: {air_date: day}});

test('tre insieme, il più nuovo di ognuno, gli errori restano fuori e si richiedono', async () => {
  let now = 0;
  let going = 0;
  let most = 0;
  const asked: string[] = [];
  const store = new PodcastNewStore(
    async (_p, show) => {
      asked.push(show);
      most = Math.max(most, ++going);
      await new Promise<void>(r => setTimeout(() => r(), 1));
      going--;
      if (show === 's3') {
        throw new Error('giù');
      }
      return BrowseResponse.fromPartial({items: [ep(`${show}-a`, '2026-01-01'), ep(`${show}-b`, '2026-02-01')]});
    },
    () => 'p1',
    () => now,
  );
  const ids = Array.from({length: 8}, (_, i) => `s${i}`);
  const got = await store.latest('pod', ids);
  expect(most).toBe(3);
  expect([...got.keys()]).toEqual(ids.filter(s => s !== 's3'));
  expect(got.get('s0')?.id).toBe('s0-b');

  asked.length = 0;
  await store.latest('pod', ids);
  expect(asked).toEqual(['s3']);
  now = 31 * 60 * 1000;
  asked.length = 0;
  await store.latest('pod', ids);
  expect(asked).toHaveLength(8);
});
