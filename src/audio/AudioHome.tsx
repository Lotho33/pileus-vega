// The home of a music or podcast plugin (pileus-player's tv_audio_home.dart):
// a greeting and rows of covers, no film-sized picture. Music: what was played
// here last, what is saved, the plugin's catalogs. Podcasts: to finish, the
// ones followed, the catalogs.

import React, {useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {StyleSheet, View} from 'react-native';
import {useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {Text} from '../components/Text';
import {FocusButton} from '../components/FocusButton';
import {mycelium} from '../core/api';
import {isMusicPlugin} from '../core/covers';
import {focusSoon} from '../core/focus';
import {myListCatalogItem, useMyList} from '../core/myList';
import {HOME_ROW_MAX_ITEMS, showsMoreSlot} from '../core/paging';
import * as perf from '../core/perf';
import {remoteAccessAsking} from '../core/remote';
import type {CatalogDef, CatalogItem, ContinueWatchingItem, PluginInfo} from '../gen/media';
import type {HomeLayout} from '../home/layout';
import {CardModel, cwCard} from '../home/model';
import {EmptyPage} from '../home/PluginHome';
import {colors, scaledStyles} from '../theme';
import {AudioShelves, Shelf} from './AudioShelves';
import {newPodcastEpisodes} from './newPodcastEpisodes';
import {recentSongs, songItem} from './recentSongs';
import {audioCard} from './request';

/** "Fatti per te": as many artists as this, the ones heard last. */
const MADE_FOR_MAX = 10;

interface Row {
  items: CatalogItem[];
  page: number;
  hasMore: boolean;
  /** Asking for the first page (0) or the next one. */
  loading: boolean;
  failed: boolean;
}

const NEW_ROW: Row = {items: [], page: 0, hasMore: true, loading: true, failed: false};

/** What a row's OK plays around the card it is on. */
interface Group {
  id: string;
  title: string;
  cards: CardModel[];
  items?: CatalogItem[];
  itemsFor?: (index: number) => CatalogItem[];
}

export function greetingAt(d: Date): string {
  const h = d.getHours();
  return h >= 5 && h < 13 ? 'Buongiorno' : h >= 13 && h < 18 ? 'Buon pomeriggio' : 'Buonasera';
}

export function AudioHome({
  plugin,
  catalogs,
  cw,
  L,
  navOpen,
  inactive,
  refocus,
  onOpenNav,
  onOpenSearch,
  onOpenItem,
  onEmptyChange,
  cardIndex,
}: {
  plugin: PluginInfo;
  catalogs: CatalogDef[];
  cw: ContinueWatchingItem[];
  L: HomeLayout;
  navOpen: boolean;
  inactive: boolean;
  refocus: {token: number; restore: boolean};
  onOpenNav: () => void;
  onOpenSearch: () => void;
  onOpenItem: (card: CardModel, among?: CatalogItem[]) => void;
  onEmptyChange?: (empty: boolean) => void;
  cardIndex?: React.MutableRefObject<number>;
}) {
  const id = plugin.pluginId;
  const music = isMusicPlugin(id);
  const [rows, setRows] = useState<Record<string, Row>>({});
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const inFlight = useRef(new Set<string>());
  const load = useCallback(
    async (cat: string) => {
      const cur = rowsRef.current[cat] ?? NEW_ROW;
      if (inFlight.current.has(cat) || !cur.hasMore) {
        return;
      }
      inFlight.current.add(cat);
      setRows(r => ({...r, [cat]: {...cur, loading: true, failed: false}}));
      let next: Row;
      try {
        const r = await mycelium.getCatalog(id, cat, cur.page + 1);
        const seen = new Set(cur.items.map(i => i.id));
        const more = r.items.filter(i => !seen.has(i.id) && !!seen.add(i.id));
        next = {
          items: [...cur.items, ...more],
          page: cur.page + 1,
          // A page with nothing new ends the row (see PluginHome's loadMore).
          hasMore: r.hasMore && more.length > 0,
          loading: false,
          failed: false,
        };
      } catch {
        next = {...cur, loading: false, failed: true};
      }
      inFlight.current.delete(cat);
      if (alive.current) {
        setRows(r => ({...r, [cat]: next}));
      }
    },
    [id],
  );

  // All the first pages, two at a time: the rows below show from the start.
  const ids = catalogs.map(c => c.id).join('\n');
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const todo = ids.split('\n').filter(c => c && !rowsRef.current[c]?.page);
    let stop = false;
    const work = async () => {
      while (!stop && todo.length) {
        await load(todo.shift()!);
      }
    };
    work();
    work();
    return () => {
      stop = true;
    };
  }, [ids, again, load]);

  const {items: saved} = useMyList();
  const recent = useSyncExternalStore(recentSongs.subscribe, () => recentSongs.list(id));
  const songs = useMemo(() => recent.map(songItem), [recent]);

  // "Nuove puntate": the shows heard or saved, browsed three at a time and
  // only with the home on screen; the store keeps an answer for half an hour.
  const shows = useMemo(() => {
    if (music) {
      return [];
    }
    const list: string[] = [];
    const seen = new Set<string>();
    const add = (s: string) => {
      if (s && !seen.has(s)) {
        seen.add(s);
        list.push(s);
      }
    };
    cw.forEach(c => add(c.parentId));
    saved.filter(i => i.pluginId === id && i.mediaType === 'podcast').forEach(i => add(i.mediaId));
    return list;
  }, [music, id, cw, saved]);
  const [fresh, setFresh] = useState<CatalogItem[]>([]);
  const freshOf = useRef('');
  const showsKey = shows.join('\n');
  const showsRef = useRef(shows);
  showsRef.current = shows;
  useEffect(() => {
    const list = showsRef.current;
    if (!list.length || inactive) {
      return;
    }
    let stop = false;
    newPodcastEpisodes.row(id, list).then(items => {
      const sig = items.map(i => i.id).join('\n');
      if (!stop && sig !== freshOf.current) {
        freshOf.current = sig;
        setFresh(items);
      }
    });
    return () => {
      stop = true;
    };
  }, [id, showsKey, inactive]);

  // "Fatti per te": one card per artist heard last, its newest song starts them all.
  const made = useMemo(() => {
    if (!music) {
      return {cards: [] as CardModel[], lists: [] as CatalogItem[][]};
    }
    const by = new Map<string, CatalogItem[]>();
    for (const s of songs) {
      const a = (s.extra?.artist ?? '').trim();
      if (a) {
        by.set(a, [...(by.get(a) ?? []), s]);
      }
    }
    const lists = [...by.entries()].slice(0, MADE_FOR_MAX);
    return {
      lists: lists.map(([, one]) => one),
      cards: lists.map(([name, list]) => {
        const [first] = list;
        // A song's card under the artist's name: OK plays that song, and the
        // songs of the same artist around it.
        return {...audioCard(id, first), key: `${id}:artist:${name}`, title: name, by: undefined};
      }),
    };
  }, [music, songs, id]);

  const cards = useMemo<Group[]>(() => {
    const own = saved
      .filter(i => i.pluginId === id)
      .map(myListCatalogItem)
      .filter(i => i.isDir);
    const out: Group[] = music
      ? [{id: '#recent', title: 'Ascoltati di recente', items: songs, cards: songs.map(i => audioCard(id, i))}]
      : [
          {
            id: '#cw',
            title: 'Continua ad ascoltare',
            items: [],
            cards: cw.map(i => ({...cwCard(i), square: true, by: i.navigationContext || undefined})),
          },
        ];
    if (music) {
      if (made.cards.length) {
        out.push({id: '#made', title: 'Fatti per te', cards: made.cards, itemsFor: i => made.lists[i] ?? []});
      }
    } else if (fresh.length) {
      out.push({id: '#new', title: 'Nuove puntate', items: fresh, cards: fresh.map(i => audioCard(id, i))});
    }
    out.push({
      id: '#own',
      title: music ? 'Album, artisti e playlist salvati' : 'I tuoi podcast',
      items: own,
      cards: own.map(i => audioCard(id, i)),
    });
    return out.filter(s => s.cards.length);
  }, [saved, songs, made, fresh, cw, id, music]);

  const catalogCards = useMemo(
    () => new Map(Object.entries(rows).map(([k, r]) => [k, r.items.map(i => audioCard(id, i))])),
    [rows, id],
  );

  const shelves: Shelf[] = [...cards];
  let failed = 0;
  for (const c of catalogs) {
    const r = rows[c.id] ?? NEW_ROW;
    if (!r.items.length && !r.loading) {
      failed += r.failed ? 1 : 0;
      continue;
    }
    const more = {count: r.items.length, hasMore: r.hasMore, loading: r.loading, failed: r.failed};
    shelves.push({
      id: c.id,
      title: c.name || c.id,
      cards: catalogCards.get(c.id) ?? [],
      loadMore:
        r.items.length && showsMoreSlot(more, HOME_ROW_MAX_ITEMS)
          ? {loading: r.loading, failed: r.failed, onLoad: () => load(c.id)}
          : undefined,
    });
  }
  const empty = !shelves.length;
  useEffect(() => onEmptyChange?.(empty), [empty, onEmptyChange]);

  const shown = shelves.some(s => s.cards.length > 0);
  useEffect(() => {
    if (shown) {
      perf.homeShown();
      perf.end('plugin mount');
      perf.end('plugin switch');
    }
  }, [shown]);
  useEffect(() => {
    if (cardIndex) {
      cardIndex.current = 0;
    }
  }, [cardIndex]);

  // With no card to stand on, ← and ↑ are still the menu's and the search's.
  const keys = useRef<Parameters<typeof useTVEventHandler>[0]>(() => {});
  keys.current = evt => {
    if (shown || inactive || remoteAccessAsking() || evt.eventKeyAction === 1) {
      return;
    }
    if (evt.eventType === 'left') {
      onOpenNav();
    } else if (evt.eventType === 'up') {
      onOpenSearch();
    }
  };
  useTVEventHandler(useCallback(evt => keys.current(evt), []));

  const retry = () => setAgain(n => n + 1);
  const top = L.H * 0.1;
  return (
    <View style={[StyleSheet.absoluteFill, styles.root, {paddingTop: top}]}>
      <Text style={[styles.hello, {fontSize: L.H * 0.039, marginLeft: L.hPad}]} numberOfLines={1}>
        {greetingAt(new Date())}
      </Text>
      {empty ? (
        failed ? (
          <Failed active={!inactive} onRetry={retry} />
        ) : (
          <EmptyPage
            active={!inactive}
            onRetry={() => {
              rowsRef.current = {};
              setRows({});
              retry();
            }}
          />
        )
      ) : (
        <AudioShelves
          shelves={shelves}
          L={L}
          inactive={inactive}
          refocus={refocus}
          highlightFirst={navOpen}
          onTop={onOpenSearch}
          onLeftEdge={onOpenNav}
          onActive={(_, i) => {
            if (cardIndex) {
              cardIndex.current = i;
            }
          }}
          onPress={(s, i) => {
            const own = cards.find(c => c.id === s.id);
            onOpenItem(s.cards[i], s.itemsFor ? s.itemsFor(i) : own?.items ?? rows[s.id]?.items);
          }}
        />
      )}
    </View>
  );
}

function Failed({active, onRetry}: {active: boolean; onRetry: () => void}) {
  const ref = useRef<View>(null);
  useEffect(() => (active ? focusSoon(() => ref.current) : undefined), [active]);
  return (
    <View style={styles.failed}>
      <Text style={styles.failedText}>Non è stato possibile caricare la home.</Text>
      <FocusButton ref={ref} label="Riprova" primary onPress={onRetry} />
    </View>
  );
}

const styles = scaledStyles({
  root: {backgroundColor: colors.bg},
  hello: {color: colors.textHigh, fontWeight: '800', marginBottom: 14},
  failed: {marginLeft: 56, marginTop: 40, alignItems: 'flex-start', gap: 28},
  failedText: {color: colors.textMid, fontSize: 24},
});
