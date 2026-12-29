// Full search for one plugin, port of pileus-player's search_screen: bar +
// filters button + active-filter chips, the on-screen keyboard, one row of
// results with the focused title's details under it (further pages through
// a trailing «Carica altri» card, never on their own), and the filter drawer.
// Opened from quick search's filters button with the query typed so far.

import React, {forwardRef, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Animated, Pressable, StyleSheet, View, useWindowDimensions} from 'react-native';
import {FocusTint, Presence, useCurtain, useFocusScale} from '../components/Motion';
import {Text} from '../components/Text';
import {TVFocusGuideView, useKeplerBackHandler, useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {FocusButton} from '../components/FocusButton';
import {Icon, IconName} from '../components/Icon';
import {Rating} from '../components/Rating';
import {OnScreenKeyboard} from '../components/OnScreenKeyboard';
import {pluginAudioKind} from '../audio/track';
import {mycelium} from '../core/api';
import * as perf from '../core/perf';
import {recentSearches} from '../core/recentSearches';
import {focusSoon, requestFocus, useFocusGate} from '../core/focus';
import type {PluginInfo, SearchFilter} from '../gen/media';
import {CarouselRow} from '../home/CarouselRow';
import {computeLayout} from '../home/layout';
import {CardModel, CardVariant, catalogCard, searchVariant} from '../home/model';
import {errorText} from '../state/auth';
import {colors, px, scaledStyles} from '../theme';
import {FilterPanel} from './FilterPanel';
import {ActiveFilters, optionLabel, setFilter} from './filters';
import {RowSkeleton} from '../components/Skeleton';
import {Spinner} from '../components/Spinner';
import {attachRemoteText, detachRemoteText} from '../core/remote';

const MIN_QUERY = 2;
const DEBOUNCE_MS = 350;

/**
 * The first page of a search, already answered elsewhere (the quick search's
 * preview): the row starts with it and the plugin is not asked for it again.
 */
export interface SeededResults {
  cards: CardModel[];
  variant: CardVariant;
  hasMore: boolean;
}

interface Results {
  cards: CardModel[];
  /** Mostly live results: 16:9 cards and no further pages. */
  variant: CardVariant;
  /** The query these cards came from: the next page belongs to this one. */
  query: string;
  /** And the filters: a page of another result set must not join them. */
  filters: ActiveFilters;
  page: number;
  hasMore: boolean;
  loadingMore: boolean;
  /** The last next-page request failed: the row ends in "Riprova". */
  moreFailed: boolean;
}

type FiltersStatus = 'loading' | 'ready' | 'none' | 'error';

const SquareButton = forwardRef<
  View,
  {
    icon: IconName;
    size: number;
    label: string;
    badge?: number;
    busy?: boolean;
    dim?: boolean;
    onFocus: () => void;
    onBlur?: () => void;
    onPress: () => void;
  }
>(function SquareButton({icon, size, label, badge, busy, dim, onFocus, onBlur, onPress}, ref) {
  const [focused, setFocused] = useState(false);
  const zoom = useFocusScale(focused, 1.08);
  return (
    <Animated.View collapsable={false} style={{transform: [{scale: zoom}]}}>
      <Pressable
        ref={ref}
        accessibilityLabel={label}
        onFocus={() => {
          setFocused(true);
          onFocus();
        }}
        onBlur={() => {
          setFocused(false);
          onBlur?.();
        }}
        onPress={onPress}
        style={[styles.square, {width: size, height: size}, dim && styles.dim]}>
        <FocusTint on={focused} inset={px(1)} style={styles.squareFocused} />
        {busy ? (
          <Spinner />
        ) : (
          <Icon name={icon} size={size * 0.46} color={focused ? colors.textHigh : 'rgba(242,242,240,0.7)'} />
        )}
        {badge ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{badge}</Text>
          </View>
        ) : null}
      </Pressable>
    </Animated.View>
  );
});

const ActiveChip = forwardRef<View, {label: string; onFocus: () => void; onBlur: () => void; onRemove: () => void}>(
  function ActiveChip({label, onFocus, onBlur, onRemove}, ref) {
    const [focused, setFocused] = useState(false);
    const zoom = useFocusScale(focused, 1.05);
    return (
      // ↑/↓ are the screen's (view.dart: ↑ filter button, ↓ keyboard); ←/→
      // between chips stay native.
      <TVFocusGuideView trapFocusUp trapFocusDown>
        <Animated.View collapsable={false} style={{transform: [{scale: zoom}]}}>
          <Pressable
            ref={ref}
            accessibilityLabel={`Rimuovi ${label}`}
            onFocus={() => {
              setFocused(true);
              onFocus();
            }}
            onBlur={() => {
              setFocused(false);
              onBlur();
            }}
            onPress={onRemove}
            style={styles.activeChip}>
            <FocusTint on={focused} inset={px(2)} style={styles.activeChipFocused} />
            <Text style={styles.activeChipText}>{label}</Text>
            <Icon name="close" size={px(20)} color={colors.textMid} />
          </Pressable>
        </Animated.View>
      </TVFocusGuideView>
    );
  },
);

function ItemInfo({card, H, hPad}: {card: CardModel; H: number; hPad: number}) {
  const h = card.hero;
  const s = H / 1080;
  const year = h.year > 0 ? String(h.year) : '';
  const rating = h.rating > 0 ? h.rating : 0;
  const meta = year || rating;
  const kind = card.square ? card.by : '';
  return (
    <View style={{paddingHorizontal: hPad, marginTop: 8 * s}}>
      <Text style={[styles.infoTitle, {fontSize: 34 * s}]} numberOfLines={1}>
        {h.title}
      </Text>
      {kind ? <Text style={[styles.infoMeta, {fontSize: 20 * s}]}>{kind}</Text> : null}
      {meta ? (
        <View style={styles.infoMetaRow}>
          {year ? <Text style={[styles.infoMeta, {fontSize: 20 * s}]}>{year}</Text> : null}
          {year && rating ? <Text style={[styles.infoMeta, {fontSize: 20 * s}]}>{'  ·  '}</Text> : null}
          {rating ? <Rating value={rating} fs={20 * s} textStyle={styles.infoMeta} /> : null}
        </View>
      ) : null}
      {h.genres.length ? (
        <View style={styles.genres}>
          {h.genres.slice(0, 4).map(g => (
            <View key={g} style={styles.genre}>
              <Text style={[styles.genreText, {fontSize: 17 * s}]}>{g}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {/* An album's is that same line. */}
      {h.plot && !(card.square && card.open.isDir && card.open.mediaType === 'music') ? (
        <Text style={[styles.infoPlot, {fontSize: 17 * s, lineHeight: 17 * s * 1.5}]} numberOfLines={3}>
          {h.plot}
        </Text>
      ) : null}
    </View>
  );
}

/** Title and kind under a square cover. */
const CAPTION = 21 / 1080;

export function SearchScreen({
  plugin,
  initialQuery,
  /** Page 1 of `initialQuery`, already on the caller's screen. */
  initialResults,
  covered,
  onClose,
  onOpenItem,
}: {
  plugin: PluginInfo;
  initialQuery: string;
  initialResults?: SeededResults;
  /** A details page is open on top: Back and focus belong to it. */
  covered: boolean;
  onClose: () => void;
  onOpenItem: (card: CardModel) => void;
}) {
  useEffect(() => perf.enterScreen('search'), []);
  const {width: W, height: H} = useWindowDimensions();
  const square = pluginAudioKind(plugin) !== null;
  const L = useMemo(() => {
    const l = computeLayout(W, H);
    // Records and podcasts have square covers.
    return square ? {...l, posterW: l.posterH * 0.7, posterH: l.posterH * 0.7} : l;
  }, [W, H, square]);
  const keplerBack = useKeplerBackHandler();
  const hPad = W * (48 / 1920);
  const vPad = H * (52 / 1080);
  const barH = Math.round(H * (72 / 1080));
  const label = plugin.name || plugin.pluginId;

  const [query, setQuery] = useState(initialQuery);
  // Text typed on a phone's remote lands here while this screen is open
  // (over the quick search, which gets it back on close).
  useEffect(() => {
    const sink = (t: string) => setQuery(t);
    attachRemoteText(sink);
    return () => detachRemoteText(sink);
  }, []);
  const [active, setActive] = useState<ActiveFilters>({});
  const [filters, setFilters] = useState<SearchFilter[]>([]);
  const [filtersStatus, setFiltersStatus] = useState<FiltersStatus>('loading');
  const [results, setResults] = useState<Results | null>(() =>
    initialResults
      ? {
          cards: initialResults.cards,
          variant: initialResults.variant,
          query: initialQuery.trim(),
          filters: {},
          page: 1,
          hasMore: initialResults.hasMore,
          loadingMore: false,
          moreFailed: false,
        }
      : null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [keyboardVisible, setKeyboardVisible] = useState(true);
  const [kbFocus, setKbFocus] = useState(0);
  const [panelOpen, setPanelOpen] = useState(false);
  const [focused, setFocused] = useState(0);
  const filterBtn = useRef<View>(null);
  const seq = useRef(0);
  // Whose focus a new answer may take back: the row's, and only while the
  // keyboard or the filter panel is not holding it. Read by runSearch, whose
  // deps stay plugin-only.
  const rowHoldsFocus = useRef(false);
  rowHoldsFocus.current = !keyboardVisible && !panelOpen && !covered;

  const loadFilters = useCallback(async () => {
    setFiltersStatus('loading');
    try {
      const f = await mycelium.getSearchFilters(plugin.pluginId);
      setFilters(f);
      setFiltersStatus(f.length ? 'ready' : 'none');
      return f;
    } catch {
      setFiltersStatus('error');
      return [];
    }
  }, [plugin.pluginId]);

  useEffect(() => {
    loadFilters();
  }, [loadFilters]);

  // One next page at a time: focus can step past several cards before the
  // "loading" state reaches the row.
  const moreInFlight = useRef(false);
  const runSearch = useCallback(
    async (q: string, f: ActiveFilters, page: number) => {
      if (page > 1 && moreInFlight.current) {
        return;
      }
      const id = page === 1 ? ++seq.current : seq.current;
      if (page === 1) {
        setLoading(true);
        setError('');
      } else {
        moreInFlight.current = true;
        setResults(r => (r ? {...r, loadingMore: true, moreFailed: false} : r));
      }
      try {
        const r = await mycelium.search(plugin.pluginId, q, page, f);
        if (id !== seq.current) {
          return;
        }
        setResults(prev => {
          // The query or the filters moved on while this page was on the
          // wire: appending it to the cards on screen would mix two result
          // sets (page 2 of one under page 1 of the other).
          if (page > 1 && prev && (prev.query !== q || JSON.stringify(prev.filters) !== JSON.stringify(f))) {
            return prev;
          }
          const base = page > 1 && prev ? prev.cards : [];
          const variant = page > 1 && prev ? prev.variant : searchVariant(r.items);
          const seen = new Set(base.map(c => c.key));
          const next = r.items
            .map(i => catalogCard(plugin.pluginId, i, variant))
            .filter(c => !seen.has(c.key) && !!seen.add(c.key));
          return {
            cards: [...base, ...next],
            variant,
            query: q,
            filters: f,
            page,
            // Same as the home row (PluginHome loadMore): a plugin answering
            // with a plain array repeats its results with hasMore true, and a
            // page that added nothing must end the row instead of asking for
            // the next one by itself.
            hasMore: next.length > 0 && r.hasMore,
            loadingMore: false,
            moreFailed: false,
          };
        });
        if (page === 1) {
          setFocused(0);
          // The new first card replaces the cell the focus sits on: ask for
          // it back on the row, or the native engine drops it wherever it
          // lands (a card off to the right, the header).
          if (rowHoldsFocus.current) {
            setRefocus(t => t + 1);
          }
        }
      } catch (e) {
        if (id !== seq.current) {
          return;
        }
        if (page === 1) {
          // A transient failure keeps the results already on screen: the user
          // is still typing (the debounce fires on every letter) and would
          // otherwise lose what they meant to refine.
          setError(errorText(e));
        } else {
          setResults(r => (r ? {...r, loadingMore: false, moreFailed: true} : r));
        }
      } finally {
        if (page > 1) {
          moreInFlight.current = false;
          // Dropped (a newer search moved seq on): release the row's
          // «Caricamento» latch too, or it never clears and the trailing card
          // can no longer be pressed. Ended in «Riprova» so the row does not
          // ask for the same page again by itself.
          if (id !== seq.current) {
            setResults(r =>
              r && r.query === q && r.page === page - 1 ? {...r, loadingMore: false, moreFailed: true} : r,
            );
          }
        }
        if (id === seq.current && page === 1) {
          setLoading(false);
        }
      }
    },
    [plugin.pluginId],
  );

  // Query changes are debounced; filter changes search right away.
  const lastFilters = useRef(active);
  // The query whose page 1 came with the props: already answered, so the
  // first pass must not ask the plugin for the same results a second time.
  const seededQuery = useRef(initialResults ? initialQuery.trim() : null);
  useEffect(() => {
    const q = query.trim();
    // By value, not by identity: setFilter always builds a new object, so a
    // press that leaves the values where they were would still read as a
    // change and search at 0 ms — one RPC per repeat of a held D-pad key.
    const filtersChanged = JSON.stringify(lastFilters.current) !== JSON.stringify(active);
    lastFilters.current = active;
    if (q.length < MIN_QUERY && !Object.keys(active).length) {
      seq.current++;
      setResults(null);
      setLoading(false);
      setError('');
      return;
    }
    if (q === seededQuery.current && !Object.keys(active).length) {
      seededQuery.current = null;
      return;
    }
    const t = setTimeout(() => runSearch(q, active, 1), filtersChanged ? 0 : DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query, active, runSearch]);

  const closePanel = useCallback(() => {
    setPanelOpen(false);
    focusSoon(() => filterBtn.current);
  }, []);

  const onFilterButton = async () => {
    if (filtersStatus === 'ready') {
      setPanelOpen(true);
      return;
    }
    if (filtersStatus !== 'loading') {
      const f = await loadFilters();
      if (f.length) {
        setPanelOpen(true);
      }
    }
  };

  // In and out through a curtain in the page colour (as settings).
  const curtain = useCurtain('screens', '#0D0D1A');
  const closeCurtain = curtain.close;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const leave = useCallback(() => closeCurtain(() => onCloseRef.current()), [closeCurtain]);
  useEffect(() => {
    const sub = keplerBack.addEventListener('hardwareBackPress', () => {
      if (covered) {
        return false;
      }
      if (panelOpen) {
        closePanel();
      } else {
        leave();
      }
      return true;
    });
    return () => sub.remove();
  }, [covered, panelOpen, closePanel, leave, keplerBack]);

  const gate = useFocusGate(panelOpen || covered);

  // Back from a details page: focus returns to the result that opened it.
  const [refocus, setRefocus] = useState(0);
  const wasCovered = useRef(covered);
  useEffect(() => {
    if (wasCovered.current && !covered) {
      setRefocus(t => t + 1);
    }
    wasCovered.current = covered;
  }, [covered]);

  const showKeyboard = () => {
    setKeyboardVisible(true);
    setKbFocus(t => t + 1);
  };

  // ↑ from the results brings the keyboard back (Flutter onNavigateUp). With
  // the keyboard folded the native engine sends focus to the header, so a
  // header control that receives focus straight from a result redirects it.
  const fromResults = useRef(false);
  const onHeaderFocus = () => {
    if (fromResults.current) {
      fromResults.current = false;
      showKeyboard();
    }
  };

  // ↓ from the filter button and ↑/↓ from the active filter chips as on
  // Android TV (search_screen/view.dart): filter button → first chip, or the
  // keyboard; chip → ↑ filter button, ↓ keyboard. The native engine went by
  // position: ↓ from the filter button skipped the chips for the keyboard's
  // last key.
  const headerAt = useRef<'filter' | number | null>(null);
  const chipRefs = useRef(new Map<number, View>());
  // Registered once: kepler re-subscribes the native listener whenever the
  // handler identity changes (as in PlayerScreen).
  const keyHandler = useRef<Parameters<typeof useTVEventHandler>[0]>(() => {});
  keyHandler.current = evt => {
    const at = headerAt.current;
    if (at === null || panelOpen || covered || evt.eventKeyAction === 1) {
      return;
    }
    if (evt.eventType === 'down') {
      const chip = at === 'filter' ? chipRefs.current.get(0) : undefined;
      if (chip) {
        requestFocus(chip);
      } else {
        showKeyboard();
      }
    } else if (evt.eventType === 'up' && at !== 'filter') {
      requestFocus(filterBtn.current);
    }
  };
  useTVEventHandler(useCallback(evt => keyHandler.current(evt), []));

  const cards = results?.cards ?? [];
  const onFocusCard = (i: number) => {
    fromResults.current = true;
    setFocused(i);
    // Like the Flutter search: the keyboard folds away once you browse.
    setKeyboardVisible(false);
  };

  const chips = Object.entries(active).map(([id, value]) => {
    const f = filters.find(x => x.id === id);
    return {
      id,
      label: f ? `${f.label}: ${optionLabel(f, value)}` : `${id}: ${value}`,
    };
  });

  return (
    // Sealed like settings, my list and the calendar: the engine picks the
    // nearest focusable in the pressed direction over the whole window, so a
    // bare root sent ↓ from the keyboard onto a home card under this screen —
    // one that traps the arrows back while the home ignores them.
    <TVFocusGuideView style={styles.root} trapFocusLeft trapFocusRight trapFocusUp trapFocusDown>
      <View
        style={[
          styles.header,
          {
            paddingHorizontal: hPad,
            paddingTop: vPad,
            paddingBottom: vPad * 0.4,
          },
        ]}>
        <View style={[styles.headerRow, {gap: W * 0.006}]}>
          <SquareButton icon="back" size={barH} label="Indietro" onFocus={onHeaderFocus} onPress={leave} />
          <View style={[styles.bar, {height: barH, paddingHorizontal: barH * 0.22}]}>
            <Icon name="search" size={barH * 0.4} color="rgba(255,255,255,0.4)" />
            <Text
              style={[styles.barText, !query && styles.barPlaceholder, {fontSize: barH * 0.3, marginLeft: barH * 0.18}]}
              numberOfLines={1}>
              {query || `Cerca in ${label}...`}
              {keyboardVisible ? <Text style={styles.caret}>|</Text> : null}
            </Text>
          </View>
          <TVFocusGuideView trapFocusDown>
            <SquareButton
              ref={filterBtn}
              icon="tune"
              size={barH}
              label="Filtri"
              badge={chips.length}
              busy={filtersStatus === 'loading'}
              dim={filtersStatus === 'none'}
              onFocus={() => {
                headerAt.current = 'filter';
                onHeaderFocus();
              }}
              onBlur={() => {
                headerAt.current = null;
              }}
              onPress={onFilterButton}
            />
          </TVFocusGuideView>
        </View>
        {chips.length ? (
          <View style={[styles.chips, {marginTop: vPad * 0.3}]}>
            {chips.map((c, i) => (
              <ActiveChip
                key={c.id}
                ref={v => {
                  if (v) {
                    chipRefs.current.set(i, v);
                  } else {
                    chipRefs.current.delete(i);
                  }
                }}
                label={c.label}
                onFocus={() => {
                  headerAt.current = i;
                  onHeaderFocus();
                }}
                onBlur={() => {
                  headerAt.current = null;
                }}
                onRemove={() => {
                  focusSoon(() => filterBtn.current);
                  setActive(a => setFilter(a, c.id, ''));
                }}
              />
            ))}
          </View>
        ) : null}
      </View>

      {keyboardVisible ? (
        <View style={[styles.header, {paddingHorizontal: hPad, paddingBottom: vPad * 0.6}]}>
          <OnScreenKeyboard
            value={query}
            onChange={setQuery}
            layout="search"
            showEnter={false}
            maxLength={80}
            width={W - hPad * 2}
            keyHeight={H * (46 / 1080)}
            takeFocus
            focusToken={kbFocus}
            onKeyFocus={() => {
              fromResults.current = false;
            }}
          />
        </View>
      ) : null}

      <View style={styles.results}>
        {loading && !cards.length ? (
          // The row's own shape, like a home row loading: no spinner, and
          // the cards land where the boxes were (CarouselRow then fades
          // them in once their covers are there).
          <View style={{marginTop: H * 0.01}}>
            <RowSkeleton L={L} variant={results?.variant ?? 'poster'} />
          </View>
        ) : error && !cards.length ? (
          <View style={styles.center}>
            <Text style={styles.promptTitle}>Ricerca non riuscita.</Text>
            <Text style={styles.promptText}>{error}</Text>
            <FocusButton label="Riprova" onPress={() => runSearch(query.trim(), active, 1)} style={styles.retry} />
          </View>
        ) : results && !cards.length ? (
          <View style={styles.center}>
            <Text style={styles.promptTitle}>Nessun risultato</Text>
            <Text style={styles.promptText}>
              {query.trim() ? `Niente per "${query.trim()}".` : 'Prova con un altro termine o filtro.'}
            </Text>
          </View>
        ) : cards.length ? (
          <View style={{marginTop: H * 0.01}}>
            {/* The last request failed but older results stay: say so above
                the row instead of replacing it. */}
            {error ? <Text style={styles.errorBar}>{error}</Text> : null}
            {loading ? <Spinner style={[styles.refreshing, {right: hPad}]} /> : null}
            {/* Keyed on the card shape alone: keying it on the first card too
                rebuilt every cell on each new query (covers reloaded, the row
                back to its short window, the cell under the focus gone). */}
            <CarouselRow
              key={results?.variant ?? 'poster'}
              cards={cards}
              variant={results?.variant ?? 'poster'}
              L={L}
              captionFs={square ? H * CAPTION : undefined}
              isInactive={gate}
              takeFocus={false}
              focusRequest={refocus ? {index: focused, token: refocus} : null}
              onFocusCard={onFocusCard}
              onPressCard={i => {
                if (cards[i]) {
                  recentSearches.add(plugin.pluginId, query);
                  onOpenItem(cards[i]);
                }
              }}
              loadMore={
                results?.hasMore && results.variant === 'poster'
                  ? {
                      loading: results.loadingMore,
                      failed: results.moreFailed,
                      // The query and the filters the loaded cards came from,
                      // not the typed and selected ones: the row pages through
                      // what is on screen.
                      onLoad: () => runSearch(results.query, results.filters, results.page + 1),
                    }
                  : undefined
              }
            />
            {cards[focused] ? <ItemInfo card={cards[focused]} H={H} hPad={hPad} /> : null}
          </View>
        ) : (
          <View style={styles.center}>
            <Icon name="search" size={H * 0.07} color={colors.textLow} />
            <Text style={styles.promptTitle}>Cerca in {label}</Text>
            <Text style={styles.promptText}>Scrivi almeno {MIN_QUERY} lettere o scegli un filtro.</Text>
          </View>
        )}
      </View>

      <Presence feature="dialogs">
        {panelOpen ? (
          <FilterPanel
            filters={filters}
            active={active}
            width={Math.min(560, Math.max(360, W * 0.32))}
            onApply={(id, v) => setActive(a => setFilter(a, id, v))}
            onReset={() => setActive({})}
            onClose={closePanel}
          />
        ) : null}
      </Presence>
      {curtain.curtain}
    </TVFocusGuideView>
  );
}

const styles = scaledStyles({
  root: {...StyleSheet.absoluteFillObject, backgroundColor: '#0D0D1A'},
  header: {backgroundColor: '#12121A'},
  headerRow: {flexDirection: 'row', alignItems: 'center'},
  bar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    backgroundColor: '#1E1E2E',
  },
  barText: {flex: 1, color: '#fff'},
  barPlaceholder: {color: 'rgba(255,255,255,0.35)'},
  caret: {color: colors.primary},
  square: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(242,242,240,0.12)',
    backgroundColor: '#1E1E2E',
  },
  squareFocused: {borderRadius: 10, borderColor: colors.primary, borderWidth: 2},
  dim: {opacity: 0.45},
  badge: {
    position: 'absolute',
    top: -6,
    right: -6,
    minWidth: 26,
    height: 26,
    borderRadius: 13,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  badgeText: {color: '#fff', fontSize: 16, fontWeight: '700'},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  activeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 16,
    paddingRight: 10,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: 'rgba(124,106,247,0.6)',
    backgroundColor: 'rgba(124,106,247,0.2)',
  },
  activeChipFocused: {borderRadius: 20, borderWidth: 2, borderColor: colors.textHigh},
  activeChipText: {color: colors.textHigh, fontSize: 18},
  results: {flex: 1},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12},
  promptTitle: {color: colors.textHigh, fontSize: 30, fontWeight: '700'},
  promptText: {color: colors.textLow, fontSize: 22, textAlign: 'center'},
  retry: {marginTop: 12},
  errorBar: {color: colors.textLow, fontSize: 20, textAlign: 'center', marginBottom: 8},
  refreshing: {position: 'absolute', top: 0},
  infoTitle: {color: colors.textHigh, fontWeight: '800'},
  infoMetaRow: {flexDirection: 'row', alignItems: 'center', marginTop: 6},
  infoMeta: {color: colors.textMid},
  genres: {flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10},
  genre: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.24)',
    backgroundColor: 'rgba(242,242,240,0.10)',
  },
  genreText: {color: colors.textMid},
  infoPlot: {color: 'rgba(242,242,240,0.65)', marginTop: 10, maxWidth: '70%'},
});
