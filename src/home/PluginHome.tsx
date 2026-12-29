// One plugin's home: hero on top, a single row at the bottom swapped with
// ↑/↓ (Continue Watching first when it has items for this plugin), like
// _StandardHomeShell in pileus-player. A catalog row loads its next pages by
// itself as focus nears the end (core/paging.ts), up to HOME_ROW_MAX_ITEMS
// cards; live rows stay on their first page (refreshed every minute).

import React, {memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {AppState, Image, Pressable, StyleSheet, View} from 'react-native';
import {Text} from '../components/Text';
import {TVFocusGuideView, useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {FocusButton} from '../components/FocusButton';
import {RowSkeleton} from '../components/Skeleton';
import {mycelium} from '../core/api';
import {remoteAccessAsking} from '../core/remote';
import {logoPending} from '../core/logo';
import {HOME_ROW_MAX_ITEMS, showsMoreSlot} from '../core/paging';
import * as perf from '../core/perf';
import {scheduleWarm} from '../core/warm';
import {focusSoon, useFocusGate} from '../core/focus';
import type {CatalogDef, CatalogItem, ContinueWatchingItem, PluginInfo} from '../gen/media';
import {colors, scaledStyles} from '../theme';
import {CarouselRow, FocusRequest} from './CarouselRow';
import {cachedCwHero, fetchCwHero} from './cwHero';
import {createHeroStore, HeroFromStore, heroImageUrls} from './Hero';
import {homeRowLayout, HomeLayout} from './layout';
import {CardModel, CardVariant, catalogCard, cwCard, variantFor} from './model';
import {catalogItemRank, isRankedCatalog, RANKED_MAX_ITEMS, rankFor} from '../core/ranking';
import {isNewEpisodesCatalog, newEpisodes, withNewEpisodesRow} from '../core/newEpisodes';
import {SectionHeader} from './SectionHeader';
import {keepsRows, useKeptRows} from './useKeptRows';

interface CatalogState {
  cards: CardModel[];
  loading: boolean;
  failed: boolean;
  /** Pages loaded so far, and whether the plugin has another. */
  page: number;
  hasMore: boolean;
  loadingMore: boolean;
  /** The last next-page request failed: the row ends in "Riprova". */
  moreFailed: boolean;
}

const firstPage = (cards: CardModel[], extra: Partial<CatalogState> = {}): CatalogState => ({
  cards,
  loading: false,
  failed: false,
  page: 1,
  hasMore: false,
  loadingMore: false,
  moreFailed: false,
  ...extra,
});

interface Row {
  id: string;
  title: string;
  variant: CardVariant;
  def?: CatalogDef;
}

const NO_CARDS: CardModel[] = [];
const LIVE_REFRESH_MS = 60_000;
// Just past the remote's key-repeat interval: a held →/← lands one hero at
// the end, a single press updates the text right away. The fanart and the
// logo fade in on their own once decoded (meta_zone.dart /
// HomeHeroBackground), so the text never waits for the images.
// After a press the hero waits for the row's glide to end (CarouselRow,
// 260 ms): swapping the backdrop mid-glide made the slide stutter.
const HERO_DEBOUNCE_MS = 260;
// No glide (focus moved within the cards on screen): just past the
// remote's repeat, so a held key still lands one hero at the end.
const HERO_QUICK_MS = 120;
const HERO_NOW = true;
// Long enough to skip the cards a quick run of presses passes over, short
// enough that a single press shows its picture almost at once (150 read as
// the backdrop lagging behind the focus).
const BG_SETTLE_MS = 90;
// Continua a guardare: how long the backdrop waits for the title's own before
// making do with the card's still.
const CW_STILL_MS = 700;

/**
 * A Continue Watching card whose backdrop isn't known yet. Its own picture is a
 * still, often with the title written in: blown up to the whole screen, it was
 * swapped for the real backdrop a moment later — two full-screen pictures
 * fetched and decoded for one.
 */
const awaitsBackdrop = (card: CardModel): boolean => !!card.open.cw && !card.hero.square && !cachedCwHero(card.open.cw);

/** What to download ahead for the hero of `card`. */
const heroDownloads = (card: CardModel, L: HomeLayout): string[] =>
  awaitsBackdrop(card) ? [] : heroImageUrls((card.open.cw && cachedCwHero(card.open.cw)) || card.hero, L);
// After a held ←/→ the backdrop swaps this far into the row's brake, not at
// its very end (it read as waiting too long): by then the row is slow and
// a decode costs it little.
const SETTLE_INTO_BRAKE = 0.6;
// ↑/↓ held: the rows are skimmed. Only the row's title moves; the row,
// its covers and the hero wait for the stop.
// No ↑/↓ for this long while skimming (or the key let go): settle.
const SKIM_SETTLE_MS = 260;
// Skimming steps at most this often (the remote repeats every ~100 ms:
// too fast to read the row titles going by).
const SKIM_STEP_MS = 450;
// With ←/→ held the hero waits for the release; this long without a new card
// counts as released too.
const HOLD_SETTLE_FALLBACK_MS = 400;
// A first page with logos the server hasn't measured yet is read again this
// long after, once per row (discovery_bloc.dart's logoMetaRetryDelay), so a
// dark logo gets its halo in this session.
const LOGO_META_RETRY_MS = 6000;

/**
 * A row that failed to load (ErrorRetryView in pileus-player): "Riprova" is
 * its focus point. A bare message left the row with nothing focusable, so
 * focus had nowhere to go and the row could only be retried by restarting.
 */
function FailedRow({active, onRetry}: {active: boolean; onRetry: () => void}) {
  const ref = useRef<View>(null);
  useEffect(() => (active ? focusSoon(() => ref.current) : undefined), [active]);
  return (
    <View style={styles.empty}>
      <Text style={[styles.emptyText, {marginTop: 0}]}>Impossibile caricare questa sezione.</Text>
      <FocusButton ref={ref} label="Riprova" primary onPress={onRetry} style={styles.emptyButton} />
    </View>
  );
}

/** "Nessun contenuto": the page's only focus point while it's shown. */
export function EmptyPage({active, onRetry}: {active: boolean; onRetry: () => void}) {
  const ref = useRef<View>(null);
  useEffect(() => (active ? focusSoon(() => ref.current) : undefined), [active]);
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>Nessun contenuto</Text>
      <Text style={styles.emptyText}>I cataloghi di questo plugin sono vuoti.</Text>
      <FocusButton ref={ref} label="Riprova" primary onPress={onRetry} style={styles.emptyButton} />
    </View>
  );
}

export function PluginHome({
  plugin,
  catalogs: pluginCatalogs,
  cw,
  L,
  navOpen,
  inactive,
  refocus,
  onOpenNav,
  onOpenSearch,
  onOpenItem,
  onCardMenu,
  onEmptyChange,
  cardIndex,
}: {
  plugin: PluginInfo;
  catalogs: CatalogDef[];
  cw: ContinueWatchingItem[];
  L: HomeLayout;
  /** The side nav is over this page: the first card keeps its focus look. */
  navOpen: boolean;
  /** Something else (nav, search, settings) owns focus and the remote. */
  inactive: boolean;
  /**
   * A new token puts focus back on the active row: its first card, or with
   * `restore` the card that had it (closing quick search).
   */
  refocus: {token: number; restore: boolean};
  onOpenNav: () => void;
  onOpenSearch: () => void;
  onOpenItem: (card: CardModel) => void;
  /** Select held on a card; `def` is the card's catalog (none for CW). */
  onCardMenu: (card: CardModel, def?: CatalogDef) => void;
  /** The page turned into (or out of) "Nessun contenuto". */
  onEmptyChange?: (empty: boolean) => void;
  /** Kept up to date with the card focus is on in the active row (Back). */
  cardIndex?: React.MutableRefObject<number>;
}) {
  // The plugin's rows, with "Nuovi episodi" second (core/newEpisodes.ts).
  const catalogs = useMemo(() => withNewEpisodesRow(pluginCatalogs), [pluginCatalogs]);
  const [state, setState] = useState<Record<string, CatalogState>>({});
  const stateRef = useRef(state);
  stateRef.current = state;

  const cwCards = useMemo(() => cw.map(cwCard), [cw]);

  // Rows that are known to be empty drop out, so ↓ never lands on nothing.
  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    if (cwCards.length) {
      out.push({id: 'cw', title: 'Continua a guardare', variant: 'landscape'});
    }
    for (const def of catalogs) {
      const s = state[def.id];
      if (s && !s.loading && !s.failed && s.cards.length === 0) {
        continue;
      }
      out.push({
        id: def.id,
        title: def.name || def.id,
        variant: variantFor(def),
        def,
      });
    }
    return out;
  }, [catalogs, cwCards.length, state]);

  // Every catalog came back empty — or the profile hides them all, which
  // leaves `catalogs` with nothing in it: one focus point, "Nessun contenuto"
  // (OK retries, ←/Back open the nav — HomeScreen handles Back). Without this
  // the page fell through to the skeleton row and stayed "caricando" forever.
  const empty =
    rows.length === 0 &&
    (catalogs.length === 0 ||
      catalogs.every(c => {
        const st = state[c.id];
        return st && !st.loading && !st.failed;
      }));
  useEffect(() => onEmptyChange?.(empty), [empty, onEmptyChange]);

  const [rowId, setRowId] = useState<string>(() => (cwCards.length ? 'cw' : catalogs[0]?.id ?? ''));
  const rowIndex = Math.max(
    0,
    rows.findIndex(r => r.id === rowId),
  );
  const row = rows[rowIndex];

  // Hero follows the focused card, debounced so holding → doesn't decode
  // every fanart on the way.
  const heroStore = useRef(createHeroStore()).current;
  const setHero = heroStore.set;
  const heroTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusedIndex = useRef(0);
  // Mirrored for HomeScreen's Back (cardIndex), through a ref so the
  // callbacks below don't depend on the prop.
  const mirror = useRef(cardIndex);
  mirror.current = cardIndex;
  useEffect(() => {
    if (mirror.current) {
      mirror.current.current = 0;
    }
  }, []);

  // The card the hero is (or is about to be) showing: a CW details lookup
  // only lands while it's still that card.
  const heroCard = useRef('');

  const load = useCallback(
    async (def: CatalogDef) => {
      if (stateRef.current[def.id]?.loading) {
        return;
      }
      setState(s => ({...s, [def.id]: firstPage([], {loading: true})}));
      try {
        // "Nuovi episodi" (core/newEpisodes.ts) comes from GetNewEpisodes.
        // Awaited on its own line: on the device, an await inside the
        // object literal of a conditional left `items` undefined.
        let r: {items: CatalogItem[]; hasMore: boolean};
        if (isNewEpisodesCatalog(def.id)) {
          const items = await newEpisodes.forPlugin(plugin.pluginId);
          r = {items, hasMore: false};
        } else {
          r = await mycelium.getCatalog(plugin.pluginId, def.id, 1);
        }
        const variant = variantFor(def);
        const seen = new Set<string>();
        let cards = r.items
          .map(i => catalogCard(plugin.pluginId, i, variant, def.disableHeroBackground))
          .filter(c => !seen.has(c.key) && !!seen.add(c.key));
        // A Top 10: the first RANKED_MAX_ITEMS, numbered, never more pages.
        const ranked = isRankedCatalog(def);
        if (ranked) {
          cards = cards
            .slice(0, RANKED_MAX_ITEMS)
            .map((c, k) => ({...c, rank: rankFor(c.open.item ? catalogItemRank(c.open.item) : 0, k)}));
        }
        setState(s => ({
          ...s,
          [def.id]: firstPage(cards, {hasMore: !ranked && r.hasMore}),
        }));
        if (r.items.some(i => logoPending(i.logoUrl, i.logoMeta))) {
          rereadForLogoMeta(def);
        }
      } catch (err) {
        console.warn('[pileus/rowfail]', def.id, String(err), (err as Error)?.stack ?? '');
        setState(s => ({...s, [def.id]: firstPage([], {failed: true})}));
      }
    },
    // rereadForLogoMeta only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plugin.pluginId],
  );

  // The silent re-read: the measured items replace the ones on screen by
  // key, in place (same cards, same order), only while the row is still on
  // its first page. The hero picks up the focused card's measurements.
  const logoRetried = useRef(new Set<string>());
  const logoTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = logoTimers.current;
    return () => timers.forEach(clearTimeout);
  }, []);
  const rereadForLogoMeta = (def: CatalogDef) => {
    if (logoRetried.current.has(def.id)) {
      return;
    }
    logoRetried.current.add(def.id);
    const t = setTimeout(async () => {
      logoTimers.current.delete(t);
      try {
        const r = await mycelium.getCatalog(plugin.pluginId, def.id, 1);
        const variant = variantFor(def);
        const fresh = new Map(
          r.items.map(i => [
            `${plugin.pluginId}:${i.id}`,
            catalogCard(plugin.pluginId, i, variant, def.disableHeroBackground),
          ]),
        );
        setState(st => {
          const cur = st[def.id];
          if (!cur || cur.loading || cur.page !== 1) {
            return st;
          }
          return {
            ...st,
            [def.id]: {
              ...cur,
              cards: cur.cards.map(c => {
                const f = fresh.get(c.key);
                return f ? {...f, rank: c.rank} : c;
              }),
            },
          };
        });
        const shown = fresh.get(heroCard.current);
        if (shown) {
          setHero(shown.hero);
        }
      } catch {
        // The logo stays as it is; the next start measures it.
      }
    }, LOGO_META_RETRY_MS);
    logoTimers.current.add(t);
  };

  // The next page of a row, appended without repeats. One at a time per row:
  // focus can step past several cards before "loading" reaches the row.
  const moreInFlight = useRef(new Set<string>());
  const loadMore = useCallback(
    async (def: CatalogDef) => {
      const cur = stateRef.current[def.id];
      if (!cur || cur.loading || !cur.hasMore || moreInFlight.current.has(def.id)) {
        return;
      }
      moreInFlight.current.add(def.id);
      const page = cur.page + 1;
      // Only onto the list this page follows (not one reloaded meanwhile).
      const update = (f: (c: CatalogState) => CatalogState) =>
        setState(s => {
          const c = s[def.id];
          return c && c.page === cur.page && !c.loading ? {...s, [def.id]: f(c)} : s;
        });
      update(c => ({...c, loadingMore: true, moreFailed: false}));
      try {
        const r = await mycelium.getCatalog(plugin.pluginId, def.id, page);
        const variant = variantFor(def);
        update(c => {
          const seen = new Set(c.cards.map(x => x.key));
          const more = r.items
            .map(i => catalogCard(plugin.pluginId, i, variant, def.disableHeroBackground))
            .filter(x => !seen.has(x.key) && !!seen.add(x.key));
          return {
            ...c,
            cards: [...c.cards, ...more],
            page,
            // A plugin that answers with a plain array never paginates: it
            // repeats the same items with hasMore true. A page that added no
            // card ends the row, or the trailing card asks for page after page
            // by itself (core/paging.ts: nothing else stops it).
            hasMore: more.length > 0 && r.hasMore,
            loadingMore: false,
            moreFailed: false,
          };
        });
      } catch {
        update(c => ({...c, loadingMore: false, moreFailed: true}));
      } finally {
        moreInFlight.current.delete(def.id);
      }
    },
    [plugin.pluginId],
  );

  // Live rows reload silently every minute while this page is in front
  // (live_rows_refresher.dart): events go on air, start times move. Cards
  // already shown stay until the new page lands; a failure keeps them.
  // Keyed on the ids and not on the array's identity: the shell re-renders on
  // every nav/player/details change and hands an equal-but-new `catalogs`
  // each time, which used to clear this interval and restart it before its
  // first tick — a live row then reloaded only while the page sat still.
  const liveKey = catalogs.map(c => c.id).join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const live = useMemo(() => catalogs.filter(c => c.type === 'live'), [liveKey]);
  // One reload per row at a time: a pass outlives the tick whenever the server
  // is slower than 60 s (three live rows at the 23 s client deadline are
  // already 69 s), and the next tick then asks the same catalog again. Two
  // passes in flight answer out of order and the older one puts the row back
  // until the tick after it. Kept outside the effect: the interval is rebuilt
  // when the page goes behind the nav, and that request is still in flight.
  const liveInFlight = useRef(new Set<string>());
  useEffect(() => {
    if (inactive || !live.length) {
      return;
    }
    const t = setInterval(async () => {
      if (AppState.currentState !== 'active') {
        return;
      }
      for (const def of live) {
        const cur = stateRef.current[def.id];
        // A row paged past its first page keeps what's been loaded, and a row
        // still being reloaded keeps what's on screen.
        if (!cur || cur.loading || cur.page > 1 || liveInFlight.current.has(def.id)) {
          continue;
        }
        liveInFlight.current.add(def.id);
        try {
          const r = await mycelium.getCatalog(plugin.pluginId, def.id, 1);
          const variant = variantFor(def);
          const seen = new Set<string>();
          const fresh = r.items
            .map(i => catalogCard(plugin.pluginId, i, variant, def.disableHeroBackground))
            .filter(c => !seen.has(c.key) && !!seen.add(c.key));
          // An emptied row would drop out from under the focus: leave it for
          // the next full load instead.
          if (fresh.length) {
            setState(st => ({
              ...st,
              [def.id]: firstPage(fresh, {hasMore: r.hasMore}),
            }));
          }
        } catch {
          // Keep what's on screen; the next tick tries again.
        } finally {
          liveInFlight.current.delete(def.id);
        }
      }
    }, LIVE_REFRESH_MS);
    return () => clearInterval(t);
  }, [live, inactive, plugin.pluginId]);

  // Load the active row and pre-load the next one.
  useEffect(() => {
    for (const r of [rows[rowIndex], rows[rowIndex + 1]]) {
      if (r?.def && !stateRef.current[r.def.id]) {
        load(r.def);
      }
    }
  }, [rows, rowIndex, load]);

  // If CW was emptied, or the active row turned out empty, stay on a row
  // that exists.
  useEffect(() => {
    if (row && row.id !== rowId) {
      setRowId(row.id);
    }
  }, [row, rowId]);

  const activeDefId = row?.def?.id;
  const cards = useMemo(
    () => (row?.id === 'cw' ? cwCards : activeDefId ? state[activeDefId]?.cards ?? NO_CARDS : NO_CARDS),
    [row?.id, cwCards, activeDefId, state],
  );
  const rowState = row?.def ? state[row.def.id] : undefined;

  // Plugin switch timing (HomeScreen begins both on the nav's pick): the
  // page mounted, then its first row of cards on screen.
  useLayoutEffect(() => perf.end('plugin mount'), []);
  const hasCards = cards.length > 0;
  useEffect(() => {
    if (hasCards) {
      perf.end('plugin switch');
    }
  }, [hasCards]);

  // ←/→: the hero's text and logo change at once, the backdrop only once
  // focus rests (BG_SETTLE_MS): decoding a full-screen picture for every
  // card passed over was what cost the most frames in the home.
  const bgTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The hero's downloads (pictures, GetDetails, the CW hero) wait for the
  // same settle as the backdrop: a run of quick ←/→ presses passes over
  // cards, and a full-screen prefetch plus an RPC for each of them cost more
  // frames than the decode they were meant to spare.
  const dlTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stillTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dlCard = useRef('');
  const dlPending = useRef<Array<() => void>>([]);
  useEffect(
    () => () => {
      if (bgTimer.current) {
        clearTimeout(bgTimer.current);
      }
      if (dlTimer.current) {
        clearTimeout(dlTimer.current);
      }
      if (stillTimer.current) {
        clearTimeout(stillTimer.current);
      }
    },
    [],
  );
  /** Runs `run` once BG_SETTLE_MS pass with `card` still the one focused. */
  const settleDl = (card: CardModel, run: () => void) => {
    if (dlCard.current !== card.key) {
      // Another card took the focus: what the cards passed over asked for is dropped.
      dlCard.current = card.key;
      dlPending.current = [];
    }
    dlPending.current.push(run);
    if (dlTimer.current) {
      clearTimeout(dlTimer.current);
    }
    dlTimer.current = setTimeout(() => {
      dlTimer.current = null;
      const pending = heroCard.current === dlCard.current ? dlPending.current : [];
      dlPending.current = [];
      pending.forEach(f => f());
    }, BG_SETTLE_MS);
  };
  const commitHero = useCallback(
    (card: CardModel, deferBackground = false) => {
      if (bgTimer.current) {
        clearTimeout(bgTimer.current);
        bgTimer.current = null;
      }
      if (stillTimer.current) {
        clearTimeout(stillTimer.current);
        stillTimer.current = null;
      }
      heroCard.current = card.key;
      const entry = card.open.cw;
      // The details page this card opens, fetched while it has focus.
      const o = card.open;
      if (!entry && o.mediaType !== 'live' && (o.view ?? 'details') === 'details') {
        settleDl(card, () => mycelium.prefetchDetails(o.pluginId, o.mediaId));
      }
      const cached = entry && cachedCwHero(entry);
      const shown = heroStore.get();
      const shownBg = shown?.background;
      const waiting = awaitsBackdrop(card);
      // The backdrop already up stays until this title's own is known.
      const next = cached || (waiting ? {...card.hero, background: (!shown?.square && shownBg) || ''} : card.hero);
      if (shown?.key === next.key) {
        // Already showing it (focus arriving on the card ↑/↓ just put in the
        // hero): re-rendering the hero for nothing cost ~50 ms a row.
        if (
          shown.background !== next.background ||
          shown.logo !== next.logo ||
          shown.logoMeta !== next.logoMeta ||
          shown.plot !== next.plot
        ) {
          setHero(next);
        }
      } else if (deferBackground && shownBg !== undefined && shownBg !== next.background) {
        setHero({...next, background: shownBg, metaFade: true});
        bgTimer.current = setTimeout(() => {
          bgTimer.current = null;
          if (heroCard.current === card.key) {
            setHero(heroStore.get()?.key === next.key ? {...heroStore.get()!, background: next.background} : next);
          }
        }, BG_SETTLE_MS);
      } else {
        setHero(deferBackground ? {...next, metaFade: true} : next);
      }
      if (entry && (!cached || logoPending(cached.logo, cached.logoMeta))) {
        settleDl(card, () => {
          const still = () => {
            if (waiting && heroCard.current === card.key && awaitsBackdrop(card)) {
              const now = heroStore.get();
              if (now?.key === card.hero.key && now.background !== card.hero.background) {
                setHero(card.hero);
              }
            }
          };
          if (waiting) {
            stillTimer.current = setTimeout(still, CW_STILL_MS);
          }
          fetchCwHero(entry, card.hero).then(h => {
            if (h && heroCard.current === card.key) {
              setHero(h);
            } else {
              still();
            }
          });
        });
      }
    },
    [setHero, heroStore],
  );

  const firstHero = useRef(false);
  useEffect(() => {
    if (!firstHero.current && cards.length) {
      firstHero.current = true;
      perf.homeShown();
      commitHero(cards[0]);
    }
  }, [cards, commitHero]);
  // The card the hero shows is no longer the one the focus rests on: either
  // it left the row (removed from Continua a guardare) or the row reloaded
  // under it (a live row keeps its row, so a new event on top moves every card
  // a slot down). Show the card on the focused slot: the slot itself did not
  // move, so no focus event would ever refresh the background, logo and
  // details.
  useEffect(() => {
    if (!heroCard.current || !cards.length) {
      return;
    }
    const index = Math.min(focusedIndex.current, cards.length - 1);
    if (cards[index].key === heroCard.current) {
      return;
    }
    focusedIndex.current = index;
    if (mirror.current) {
      mirror.current.current = focusedIndex.current;
    }
    commitHero(cards[index]);
  }, [cards, commitHero]);
  useEffect(
    () => () => {
      if (heroTimer.current) {
        clearTimeout(heroTimer.current);
      }
    },
    [],
  );

  // Resting on a Continue Watching card is the strongest "about to resume"
  // signal the home has: warm the stream it resumes (continue_watching.dart).
  // Passing over it cancels before the dwell.
  const cancelWarm = useRef<() => void>(() => {});
  useEffect(() => () => cancelWarm.current(), []);
  useEffect(() => {
    if (inactive) {
      cancelWarm.current();
    }
  }, [inactive]);

  const showHero = useCallback(
    (card: CardModel | undefined, delay: number) => {
      if (heroTimer.current) {
        clearTimeout(heroTimer.current);
      }
      if (!card) {
        return;
      }
      // Start the downloads now, so they're under way by the time the hero
      // swaps.
      heroDownloads(card, L).forEach(u => Image.prefetch(u).catch(() => false));
      heroTimer.current = setTimeout(() => commitHero(card), delay);
    },
    [commitHero, L],
  );

  const onFocusCard = useCallback(
    (index: number, held: boolean, slid: boolean) => {
      focusedIndex.current = index;
      if (mirror.current) {
        mirror.current.current = focusedIndex.current;
      }
      const card = cards[index];
      cancelWarm.current();
      const entry = card?.open.cw;
      cancelWarm.current = entry ? scheduleWarm(entry.pluginId, entry.mediaId) : () => {};
      if (held) {
        // Passing over cards with ←/→ held: no downloads and no hero swap for
        // each of them (they piled up, and the card you stopped on waited
        // behind all of them). The row reports the release (onSettle); this
        // is only the fallback if that never comes.
        if (heroTimer.current) {
          clearTimeout(heroTimer.current);
        }
        heroTimer.current = setTimeout(() => card && showHero(card, 0), HOLD_SETTLE_FALLBACK_MS);
        return;
      }
      // Right away, as on ↑/↓ (test: does the glide suffer from it?). The
      // delays are kept for going back: HERO_DEBOUNCE_MS / HERO_QUICK_MS.
      if (HERO_NOW && card) {
        if (heroTimer.current) {
          clearTimeout(heroTimer.current);
        }
        settleDl(card, () => heroDownloads(card, L).forEach(u => Image.prefetch(u).catch(() => false)));
        commitHero(card, true);
        return;
      }
      showHero(card, slid ? HERO_DEBOUNCE_MS : HERO_QUICK_MS);
    },
    [cards, showHero, commitHero, L],
  );

  // After the row's brake (showHero downloads at once, swaps then).
  const onSettle = useCallback(
    (index: number, afterMs: number) => showHero(cards[index], Math.round(afterMs * SETTLE_INTO_BRAKE)),
    [cards, showHero],
  );

  // ── Skimming rows with ↑/↓ held ───────────────────────────────────
  const [skimming, setSkimming] = useState(false);
  const lastSwitch = useRef(0);
  // The ↑/↓ key down now (its repeats are a hold), null once released.
  const vKey = useRef<string | null>(null);
  const skimTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleRef = useRef(() => {});
  const endSkim = useCallback(() => {
    if (skimTimer.current) {
      clearTimeout(skimTimer.current);
      skimTimer.current = null;
    }
    settleRef.current();
  }, []);
  useEffect(
    () => () => {
      if (skimTimer.current) {
        clearTimeout(skimTimer.current);
      }
    },
    [],
  );

  const switchRow = useCallback(
    (delta: number, held = false) => {
      const next = rows[rowIndex + delta];
      if (!next) {
        return;
      }
      const now = Date.now();
      const since = now - lastSwitch.current;
      // Only a held key skims (its repeats, no key-up between): quick
      // separate presses each build their row, as before. Timing alone
      // turned every second press into a skim — the row blanked and the
      // home seemed to stall every two rows.
      if (held && since < SKIM_STEP_MS) {
        if (skimTimer.current) {
          clearTimeout(skimTimer.current);
        }
        skimTimer.current = setTimeout(endSkim, SKIM_SETTLE_MS);
        if (!skimming) {
          setSkimming(true);
        }
        return;
      }
      const skim = held;
      lastSwitch.current = now;
      if (skim) {
        setSkimming(true);
        if (heroTimer.current) {
          clearTimeout(heroTimer.current);
        }
        if (skimTimer.current) {
          clearTimeout(skimTimer.current);
        }
        skimTimer.current = setTimeout(endSkim, SKIM_SETTLE_MS);
        focusedIndex.current = 0;
        if (mirror.current) {
          mirror.current.current = 0;
        }
        setRowId(next.id);
        return;
      }
      focusedIndex.current = 0;
      if (mirror.current) {
        mirror.current.current = focusedIndex.current;
      }
      perf.begin('row build');
      setRowId(next.id);
      const s = next.def ? stateRef.current[next.def.id] : undefined;
      const first = next.id === 'cw' ? cwCards[0] : s?.cards[0];
      if (heroTimer.current) {
        clearTimeout(heroTimer.current);
      }
      if (first) {
        commitHero(first);
      }
    },
    [rows, rowIndex, cwCards, commitHero, endSkim, skimming],
  );
  // The stop: the row it stopped on is built (it takes focus) and its first
  // card goes up in the hero.
  settleRef.current = () => {
    if (!skimming) {
      return;
    }
    setSkimming(false);
    const first = cards[0];
    if (first) {
      commitHero(first);
    }
  };

  // Opening a panel ignores card focus for a moment: the key that opened it
  // can also move native focus onto some card before the panel's state lands.
  // and when a panel closes, the native engine's own pick lands first.
  const gate = useFocusGate(inactive);
  const suppressUntil = useRef(0);
  const isInactive = useCallback(() => gate() || Date.now() < suppressUntil.current, [gate]);
  const suppress = () => {
    suppressUntil.current = Date.now() + 250;
  };

  // A held ← only steps back through the row and stops on the first card;
  // only a fresh press there opens the nav (card_carousel_block_view.dart).
  const leftHeld = useRef(false);
  // Registered once: kepler re-subscribes the native listener whenever the
  // handler identity changes (as in PlayerScreen).
  const keyHandler = useRef<Parameters<typeof useTVEventHandler>[0]>(() => {});
  keyHandler.current = evt => {
    let vHeld = false;
    if (evt.eventType === 'up' || evt.eventType === 'down') {
      if (evt.eventKeyAction === 1) {
        vKey.current = null;
        if (skimming) {
          endSkim();
        }
        return;
      }
      vHeld = vKey.current === evt.eventType;
      vKey.current = evt.eventType;
    }
    if (evt.eventType === 'left') {
      const repeat = leftHeld.current && evt.eventKeyAction !== 1;
      leftHeld.current = evt.eventKeyAction !== 1;
      if (repeat) {
        return;
      }
    }
    // A phone's request is on screen (components/RemoteAccessDialog): its
    // buttons take the keys, the row must not open anything behind it.
    if (inactive || remoteAccessAsking() || evt.eventKeyAction === 1) {
      return;
    }
    // "Nessun contenuto" is the page's only focus point: only ← leaves it.
    if (empty && evt.eventType !== 'left') {
      return;
    }
    switch (evt.eventType) {
      case 'down':
        switchRow(1, vHeld);
        break;
      case 'up':
        if (rowIndex === 0) {
          suppress();
          onOpenSearch();
        } else {
          switchRow(-1, vHeld);
        }
        break;
      case 'left':
        // With cards, the row says when ← is meant for the nav (onLeftEdge).
        if (!cards.length && focusedIndex.current === 0) {
          suppress();
          onOpenNav();
        }
        break;
    }
  };
  useTVEventHandler(useCallback(evt => keyHandler.current(evt), []));

  const focusRequest: FocusRequest | null = useMemo(
    () =>
      refocus.token
        ? {
            token: refocus.token,
            index: refocus.restore ? focusedIndex.current : 0,
          }
        : null,
    [refocus],
  );

  const cardsOf = (r: (typeof rows)[number]) =>
    r.id === 'cw' ? cwCards : r.def ? state[r.def.id]?.cards ?? NO_CARDS : NO_CARDS;
  const kept = useKeptRows(
    rows.map(r => r.id),
    rowIndex,
    // Not the live ones: they reload every minute, and sit lower.
    id => rows.some(r => r.id === id && r.variant !== 'live' && cardsOf(r).length > 0),
    !inactive && !skimming,
  );
  const homeRow = (r: (typeof rows)[number], asleep: boolean) => {
    const list = cardsOf(r);
    const s = r.def ? state[r.def.id] : undefined;
    if (!list.length) {
      return null;
    }
    return (
      <HomeRow
        // A new first card remounts the row (focus on it): what closing
        // the player wants on Continue Watching, where the title just
        // watched moves to the front. Not on a live row, which reloads
        // itself every minute: browsing it, focus jumped back to the
        // first card whenever an event dropped off the front.
        key={r.def?.type === 'live' ? r.id : `${r.id}:${list[0].key}`}
        asleep={asleep}
        trapVertical
        cards={list}
        variant={r.variant ?? 'poster'}
        L={L}
        isInactive={isInactive}
        takeFocus={!inactive && !asleep}
        focusRequest={asleep ? null : focusRequest}
        highlightFirst={navOpen && !asleep}
        onFocusCard={onFocusCard}
        onSettle={onSettle}
        onLeftEdge={() => {
          if (!inactive) {
            suppress();
            onOpenNav();
          }
        }}
        // Covered (settings, a dialog…): a card that caught stray focus
        // mustn't act on the OK meant for the panel above.
        onPressCard={i => !isInactive() && list[i] && onOpenItem(list[i])}
        onLongPressCard={i => !isInactive() && list[i] && onCardMenu(list[i], r.def)}
        ranked={isRankedCatalog(r.def)}
        loadMore={
          r.def &&
          r.def.type !== 'live' &&
          s &&
          showsMoreSlot(
            {
              count: s.cards.length,
              hasMore: s.hasMore,
              loading: s.loadingMore,
              failed: s.moreFailed,
            },
            HOME_ROW_MAX_ITEMS,
          )
            ? {
                loading: s.loadingMore,
                failed: s.moreFailed,
                onLoad: () => r.def && loadMore(r.def),
              }
            : undefined
        }
      />
    );
  };

  return (
    <View style={StyleSheet.absoluteFill}>
      <HeroFromStore store={heroStore} L={L} />
      {row ? (
        <SectionHeader title={row.title} active={rowIndex} total={rows.length} L={L} large={row.variant === 'live'} />
      ) : null}
      {/* shell.dart anchors the strip to the bottom: a live row's shorter
          cards (with a 0.08 focus margin, not 0.10) sit lower than posters. */}
      <View
        style={[
          styles.strip,
          {top: L.carouselTop + L.headerH + (row?.variant === 'live' ? 1.2 * L.posterH - 1.18 * L.liveH : 0)},
        ]}>
        {/* Always in the rows' own order: a row moved among its siblings
            would lose the focus it holds. */}
        {rows.map(r => {
          const up = r.id === row?.id && !skimming;
          return (up || kept.includes(r.id)) && homeRow(r, !up);
        })}
        {skimming ? (
          // Skimming: the row's shape only, nothing loads or draws covers;
          // the holder keeps the focus (the row's cards are gone).
          <SkimHolder L={L} variant={row?.variant ?? 'poster'} />
        ) : cards.length ? null : rowState?.failed && row?.def ? (
          <FailedRow active={!inactive} onRetry={() => row.def && load(row.def)} />
        ) : empty ? (
          <EmptyPage
            active={!inactive}
            onRetry={() => {
              logoRetried.current.clear();
              setState({});
            }}
          />
        ) : (
          // _SkeletonRow in continue_watching.dart, not a spinner.
          <RowSkeleton
            L={L}
            variant={row?.variant === 'landscape' || row?.variant === 'live' ? row.variant : 'poster'}
          />
        )}
      </View>
    </View>
  );
}

const styles = scaledStyles({
  strip: {position: 'absolute', left: 0, right: 0, bottom: 0},
  kept: {position: 'absolute', left: 0, right: 0, top: 0, willChange: 'transform'} as object,
  empty: {marginLeft: 56, marginTop: 40, alignItems: 'flex-start'},
  emptyTitle: {color: colors.textHigh, fontSize: 36, fontWeight: '700'},
  emptyText: {color: colors.textMid, fontSize: 24, marginTop: 10},
  emptyButton: {marginTop: 28},
});

/**
 * A row of the home. Asleep it waits off the bottom of the screen, drawn on a
 * layer of its own: waking it moves the layer up. Asleep before and after, it
 * renders only for new cards.
 */
const HomeRow = memo(
  function HomeRow(p: React.ComponentProps<typeof CarouselRow>) {
    const L = useMemo(() => homeRowLayout(p.L, p.variant), [p.L, p.variant]);
    const row = <CarouselRow {...p} L={L} />;
    if (!keepsRows()) {
      return row;
    }
    return (
      <View
        {...({dataSet: p.asleep ? ASLEEP : AWAKE} as object)}
        style={[styles.kept, {transform: [{translateY: p.asleep ? p.L.H : 0}]}]}>
        {row}
      </View>
    );
  },
  (a, b) => !!a.asleep && !!b.asleep && a.cards === b.cards && a.L === b.L,
);
/** Read by the web build's arrows (web/spatial.ts): nothing here to focus. */
const ASLEEP = {asleep: ''};
const AWAKE = {};

/** The strip while rows are skimmed: skeleton boxes and a focus holder. */
function SkimHolder({L, variant}: {L: HomeLayout; variant: CardVariant}) {
  const hold = useRef<View>(null);
  useEffect(() => focusSoon(() => hold.current), []);
  return (
    <TVFocusGuideView trapFocusLeft trapFocusRight trapFocusUp trapFocusDown>
      <Pressable ref={hold} accessibilityLabel="Scorrimento" style={StyleSheet.absoluteFill} />
      <RowSkeleton L={L} variant={variant === 'landscape' || variant === 'live' ? variant : 'poster'} />
    </TVFocusGuideView>
  );
}
