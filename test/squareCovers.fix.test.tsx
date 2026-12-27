// Un album o un podcast ha una copertina quadrata: l'hero, la pagina film e il
// player la stiravano a tutto schermo (544 px su 1920), sgranata.
import React from 'react';
import TestRenderer, {act, type ReactTestRenderer} from 'react-test-renderer';
import {fullCoverUrl, isAudioPlugin, notePlugins} from '../src/core/covers';
import {CatalogItem, ContinueWatchingItem} from '../src/gen/media';
import {PosterCard} from '../src/home/Cards';
import {Hero, heroCoverBox, heroImageUrls} from '../src/home/Hero';
import {computeLayout} from '../src/home/layout';
import {catalogCard, cwCard} from '../src/home/model';

const L = computeLayout(1920, 1080);
const ART = 'https://lh3.googleusercontent.com/abc=w544-h544-l90-rj';
const album = CatalogItem.fromPartial({id: 'a', title: 'Album', mediaType: 'music', isDir: true, posterUrl: ART});
const film = CatalogItem.fromPartial({id: 'f', title: 'Film', mediaType: 'movie', posterUrl: 'https://x.org/f.jpg'});

function render(el: React.ReactElement): ReactTestRenderer {
  let r!: ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(el);
  });
  return r;
}

type P = {source?: {uri?: string}; style?: unknown};
const widths = (r: ReactTestRenderer) =>
  r.root
    .findAll(n => (n.props as P).source?.uri !== undefined)
    .map(n => (Object.assign({}, ...[(n.props as P).style].flat(9)) as {width: number}).width);

test('the host is asked for a large cover', () => {
  expect(fullCoverUrl(ART)).toBe('https://lh3.googleusercontent.com/abc=w1200-h1200-l90-rj');
  expect(fullCoverUrl('https://is1-ssl.mzstatic.com/image/thumb/a.jpg/600x600bb.jpg')).toBe(
    'https://is1-ssl.mzstatic.com/image/thumb/a.jpg/1200x1200bb.jpg',
  );
  expect(fullCoverUrl('https://a.it/p.jpg')).toBe('https://a.it/p.jpg');
});

test('hero: a cover in its box above the row, a film across the screen', () => {
  const box = heroCoverBox(L);
  expect(box.top + box.size).toBeLessThan(L.carouselTop);
  expect(box.left).toBeGreaterThan(L.hPad + L.metaW);
  const hero = catalogCard('yt', album, 'poster').hero;
  expect(hero.square).toBe(true);
  const w = widths(render(<Hero item={hero} L={L} />));
  expect(w.length).toBeGreaterThan(0);
  expect(new Set(w)).toEqual(new Set([box.size]));
  expect(heroImageUrls(hero, L)).toHaveLength(1);
  expect(widths(render(<Hero item={catalogCard('m', film, 'poster').hero} L={L} />))).toContain(L.W);
});

test('hero: real fanart still fills the screen', () => {
  const withFanart = {...album, extra: {fanart_url: 'https://x.org/wide.jpg'}};
  const hero = catalogCard('yt', withFanart, 'poster').hero;
  expect(hero.square).toBe(false);
  expect(hero.background).toBe('https://x.org/wide.jpg');
});

test('poster card: the cover is square and the title is under it', () => {
  const card = catalogCard('yt', album, 'poster');
  const r = render(<PosterCard card={card} preferred={false} width={200} height={300} onFocus={() => {}} onPress={() => {}} />);
  const styles = r.root
    .findAll(n => (n.props as P).source?.uri !== undefined)
    .map(n => Object.assign({}, ...[(n.props as P).style].flat(9)) as {width: number; height: number});
  expect(styles.length).toBeGreaterThan(0);
  styles.forEach(s => expect(s.width).toBe(s.height));
  expect(JSON.stringify(r.toJSON())).toContain('Album');
});

test('continue watching: told by the plugin, only when it holds nothing else', () => {
  notePlugins([
    {pluginId: 'pod', capabilities: [], catalogs: [{type: 'podcast'}]},
    {pluginId: 'jelly', capabilities: [], catalogs: [{type: 'movie'}, {type: 'music'}]},
  ]);
  expect(isAudioPlugin('pod')).toBe(true);
  expect(isAudioPlugin('jelly')).toBe(false);
  const cw = (pluginId: string) => cwCard(ContinueWatchingItem.fromPartial({pluginId, mediaId: '1', poster: ART}));
  expect(cw('pod').hero.square).toBe(true);
  expect(cw('jelly').hero.square).toBe(false);
});
