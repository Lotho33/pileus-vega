// Quick search, port of pileus-player's quick_search_area: a bar at the top
// of the home, opened with ↑ from the first row. It expands in place into
// the on-screen keyboard plus a live preview row of results for the active
// plugin; the filters button and "Vedi tutti i risultati" under the
// preview open the full SearchScreen with the query. Focus is trapped in
// the panel: only Back and the X close it.

import {attachRemoteText, detachRemoteText} from '../core/remote';
import React, {memo, useCallback, useEffect, useRef, useState, startTransition} from 'react';
import {Animated, FlatList, Pressable, View, Platform} from 'react-native';
import {Text} from '../components/Text';
import {TVFocusGuideView} from '@amazon-devices/react-native-kepler';
import {Icon, IconName} from '../components/Icon';
import {OnScreenKeyboard} from '../components/OnScreenKeyboard';
import {mycelium} from '../core/api';
import {RecentSearchRecorder, recentSearches} from '../core/recentSearches';
import type {PluginInfo} from '../gen/media';
import {colors, px, scaledStyles} from '../theme';
import {LandscapeCard, PosterCard} from './Cards';
import type {HomeLayout} from './layout';
import type {SeededResults} from '../search/SearchScreen';
import {audioKindOf} from '../audio/track';
import {captionBlock} from './CarouselRow';
import {CardModel, CardVariant, catalogCard, searchVariant} from './model';
import {FadeAway, FadeIn, FocusTint, useFocusScale} from '../components/Motion';
import {useLowPower} from '../core/lowPower';
import {motionOn} from '../core/motion';

/** The page the preview answered, and the term it answered it for. */
type Answered = SeededResults & {query: string};

const MIN_QUERY = 2;
const DEBOUNCE_MS = 350;
const PREVIEW_COUNT = 8;
const VISIBLE_RESULTS = 4;
/** Mostly live results: 16:9 cards, 3 slots. */
const VISIBLE_LIVE = 3;

function SquareButton({
  icon,
  label,
  size,
  onPress,
}: {
  icon: IconName;
  label: string;
  size: number;
  onPress: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const zoom = useFocusScale(focused, 1.08);
  return (
    <Animated.View collapsable={false} style={{transform: [{scale: zoom}]}}>
      <Pressable
        accessibilityLabel={label}
        onFocus={() => {
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
        }}
        onPress={onPress}
        style={[styles.square, {width: size, height: size}]}>
        <FocusTint on={focused} inset={px(1)} style={styles.squareFocused} />
        <Icon name={icon} size={size * 0.44} color="rgba(242,242,240,0.7)" />
      </Pressable>
    </Animated.View>
  );
}

// _SeeAllResultsButton: a quiet text button, outlined when focused.
function SeeAllButton({label, fontSize, onPress}: {label: string; fontSize: number; onPress: () => void}) {
  const [focused, setFocused] = useState(false);
  const color = focused ? colors.textHigh : 'rgba(242,242,240,0.6)';
  const zoom = useFocusScale(focused, 1.05);
  return (
    <Animated.View collapsable={false} style={{alignSelf: 'center', transform: [{scale: zoom}]}}>
      <Pressable
        accessibilityLabel={label}
        onFocus={() => {
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
        }}
        onPress={onPress}
        style={styles.seeAll}>
        <FocusTint on={focused} inset={px(2)} style={styles.seeAllOn} />
        <Icon name="grid" size={fontSize * 1.2} color={focused ? colors.textHigh : 'rgba(255,255,255,0.54)'} />
        <Text style={{fontSize, color}}>{label}</Text>
      </Pressable>
    </Animated.View>
  );
}

// Geometry of the Flutter preview (fixed_carousel.dart with 4 slots): the
// panel's own catalog padding, 4 cards plus a 0.16 peek of the next one,
// the focused card pinned in the first slot until the row's end. Whole
// pixels, so the slide never drifts off the slots. `maxCardH` keeps the
// panel (and the see-all button under it) on screen.
const PEEK = 0.16;

/**
 * The preview row, memoized and holding no focus state: the row re-renders
 * while the query is typed and on every ←/→, and a fresh renderItem per render
 * put all the preview cards back to work for a look that had not changed. The
 * focused index stays above, where it only feeds the title.
 */
const Preview = memo(function Preview({
  cards,
  variant,
  width,
  maxCardH,
  onOpen,
  onFocus,
}: {
  cards: CardModel[];
  variant: CardVariant;
  width: number;
  maxCardH: number;
  onOpen: (card: CardModel) => void;
  /** A ←/→ landed on another card: the title above follows it. */
  onFocus: (index: number) => void;
}) {
  const list = useRef<FlatList<CardModel>>(null);
  const pad = Math.round(width * (56 / 1920));
  const gap = Math.round(width * (20 / 1920));
  const live = variant === 'landscape';
  const slots = live ? VISIBLE_LIVE : VISIBLE_RESULTS;
  // Records and podcasts have square covers.
  const square = !!cards[0] && audioKindOf(cards[0].open.pluginId, cards[0].open.mediaType) !== null;
  const ratio = live ? 9 / 16 : square ? 1 : 1.5;
  // Title and kind under each: a song and its album can look the same.
  const captionFs = square ? width * 0.0165 : 0;
  const under = captionFs ? captionBlock(captionFs) : 0;
  const cardW = Math.round(Math.min((width - pad * 2 - gap * slots) / (slots + PEEK), (maxCardH - under) / ratio));
  const cardH = Math.round(cardW * ratio);
  const Card = live ? LandscapeCard : PosterCard;
  const stride = cardW + gap;
  return (
    // autoFocus: ↓ from the keyboard lands on the first result (then the
    // last one focused), as on Android TV — not the nearest card.
    <TVFocusGuideView autoFocus>
      <FlatList
        ref={list}
        horizontal
        data={cards}
        keyExtractor={c => c.key}
        getItemLayout={(_, index) => ({length: stride, offset: stride * index, index})}
        scrollEnabled={false}
        showsHorizontalScrollIndicator={false}
        style={{width, height: cardH * 1.12 + under}}
        contentContainerStyle={{paddingHorizontal: pad}}
        renderItem={({item, index}) => (
          <View style={[styles.cell, {width: stride}]}>
            <Card
              card={item}
              width={cardW}
              height={cardH}
              captionFs={captionFs || undefined}
              preferred={false}
              onFocus={() => {
                onFocus(index);
                const first = Math.max(0, Math.min(index, cards.length - slots));
                list.current?.scrollToOffset({offset: stride * first, animated: true});
              }}
              onPress={() => onOpen(item)}
            />
          </View>
        )}
      />
    </TVFocusGuideView>
  );
});

/** The preview's title, and the row itself (which does not follow the title). */
const Results = memo(function Results({
  cards,
  variant,
  width,
  maxCardH,
  onOpen,
}: {
  cards: CardModel[];
  variant: CardVariant;
  width: number;
  maxCardH: number;
  onOpen: (card: CardModel) => void;
}) {
  const [focused, setFocused] = useState(0);
  const title = cards[focused]?.title ?? cards[0]?.title ?? '';
  return (
    <View>
      {/* Covers of music and podcasts say it themselves. */}
      {cards[0]?.square ? null : (
        <Text style={[styles.resultTitle, {fontSize: width * 0.0195}]} numberOfLines={1}>
          {title}
        </Text>
      )}
      <Preview cards={cards} variant={variant} width={width} maxCardH={maxCardH} onOpen={onOpen} onFocus={setFocused} />
    </View>
  );
});

// "Ricerche recenti" (recent_row.dart): with nothing typed, the profile's
// recent searches for this plugin as chips, then "Cancella".
function RecentChip({
  label,
  icon,
  dim,
  fontSize,
  onPress,
}: {
  label: string;
  icon: IconName;
  dim?: boolean;
  fontSize: number;
  onPress: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const zoom = useFocusScale(focused, 1.05);
  return (
    <Animated.View collapsable={false} style={{transform: [{scale: zoom}]}}>
      <Pressable
        accessibilityLabel={label}
        onFocus={() => {
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
        }}
        onPress={onPress}
        style={[
          styles.chip,
          {paddingHorizontal: fontSize * 0.8, paddingVertical: fontSize * 0.4, gap: fontSize * 0.4},
        ]}>
        <FocusTint on={focused} inset={px(2)} style={styles.chipOn} />
        <Icon name={icon} size={fontSize * 1.2} color={focused ? colors.textHigh : 'rgba(255,255,255,0.54)'} />
        <Text
          style={{fontSize, color: focused ? colors.textHigh : dim ? 'rgba(242,242,240,0.5)' : 'rgba(242,242,240,0.8)'}}
          numberOfLines={1}>
          {label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

function RecentRow({
  queries,
  fontSize,
  onPick,
  onClear,
}: {
  queries: string[];
  fontSize: number;
  onPick: (q: string) => void;
  onClear: () => void;
}) {
  return (
    <View style={styles.recent}>
      <Text style={[styles.recentTitle, {fontSize: fontSize * 0.8, marginBottom: fontSize * 0.66}]}>
        RICERCHE RECENTI
      </Text>
      <View style={[styles.recentWrap, {gap: fontSize * 0.53}]}>
        {queries.map(q => (
          <RecentChip key={q} label={q} icon="history" fontSize={fontSize} onPress={() => onPick(q)} />
        ))}
        <RecentChip label="Cancella" icon="delete" dim fontSize={fontSize} onPress={onClear} />
      </View>
    </View>
  );
}

/** On the home this long, the closed panel is built. */
const AHEAD_MS = 3000;

/**
 * Web build under Hardware modesto: the panel is built once, at rest, and
 * kept off screen while closed. Its keyboard and chips are ~200 views, 340-480
 * ms of the 2018 Samsung for every ↑ that opens it. (It has no entrance to
 * play there: with the animations on, it's built as it opens.)
 */
function useBuiltAhead(open: boolean): boolean {
  const wanted = useLowPower() && Platform.OS === 'web';
  const [built, setBuilt] = useState(false);
  useEffect(() => {
    if (!wanted || built) {
      return;
    }
    const t = setTimeout(() => startTransition(() => setBuilt(true)), open ? 0 : AHEAD_MS);
    return () => clearTimeout(t);
  }, [wanted, built, open]);
  return wanted && built;
}

export function QuickSearch({
  plugin,
  L,
  open,
  onClose,
  onOpenItem,
  onOpenFullSearch,
  onRemoteOpen,
}: {
  plugin: PluginInfo;
  L: HomeLayout;
  open: boolean;
  onClose: () => void;
  onOpenItem: (card: CardModel) => void;
  onOpenFullSearch: (query: string, page1?: SeededResults) => void;
  /** Text typed on a phone (core/remote.ts) opens the search. */
  onRemoteOpen?: () => void;
}) {
  const [query, setQuery] = useState('');
  // Closing: the panel still on screen, fading away (see FadeAway).
  const [leaving, setLeaving] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    setLeaving(!open && motionOn('quickSearch'));
  }
  // Text typed on a phone (core/remote.ts): it replaces the query and opens
  // the search, as if typed on the on-screen keyboard.
  const remoteOpen = useRef(onRemoteOpen);
  remoteOpen.current = onRemoteOpen;
  useEffect(() => {
    const sink = (t: string) => {
      setQuery(t);
      remoteOpen.current?.();
    };
    attachRemoteText(sink);
    return () => detachRemoteText(sink);
  }, []);
  const [results, setResults] = useState<CardModel[] | null>(null);
  const [variant, setVariant] = useState<CardVariant>('poster');
  /** Results past the preview (the "+N" of the see-all button). */
  const [more, setMore] = useState(0);
  /** The whole page the preview answered, for the handoff to the full search. */
  const answered = useRef<Answered | null>(null);
  const [pending, setPending] = useState(false);
  const seq = useRef(0);
  const recorder = useRef(new RecentSearchRecorder()).current;
  const [recent, setRecent] = useState<string[]>([]);
  // A new value sends focus back to the keyboard (a picked chip unmounts).
  const [kbFocus, setKbFocus] = useState(0);
  useEffect(() => () => recorder.dispose(), [recorder]);
  const kept = useBuiltAhead(open);
  const asleep = kept && !open && !leaving;
  useEffect(() => {
    if (open || kept) {
      setRecent(recentSearches.list(plugin.pluginId));
    }
  }, [open, kept, plugin.pluginId]);
  // Built ahead, the keyboard is there already: it is given the focus, where
  // a new one takes it.
  const wasAsleep = useRef(asleep);
  useEffect(() => {
    if (wasAsleep.current && open) {
      setKbFocus(n => n + 1);
    }
    wasAsleep.current = asleep;
  }, [asleep, open]);

  // Whole pixels, so the bar's edges land on the screen's.
  const barH = Math.round(L.H * 0.052);
  const pad = Math.round(L.H * (21.6 / 1080));
  const collapsedW = Math.round(Math.min(620, Math.max(320, L.W * 0.3)));
  const expandedW = Math.round(Math.min(Math.min(1200, Math.max(700, L.W * 0.6)), L.W - L.hPad * 2));
  const innerW = expandedW - pad * 2;

  // Closing forgets the query, like _dismiss() in the Flutter app — once
  // the panel has faded away, so it doesn't empty while still in view.
  useEffect(() => {
    if (!open && !leaving) {
      seq.current++;
      setQuery('');
      setResults(null);
      setPending(false);
    }
  }, [open, leaving]);

  useEffect(() => {
    const q = query.trim();
    const id = ++seq.current;
    // A keystroke supersedes the page on screen: the handoff must not carry
    // the results of a term the bar has moved on from.
    answered.current = null;
    recorder.typing();
    if (q.length < MIN_QUERY) {
      setPending(false);
      setResults(null);
      return;
    }
    setPending(true);
    const t = setTimeout(async () => {
      try {
        const r = await mycelium.search(plugin.pluginId, q);
        if (id === seq.current) {
          const seen = new Set<string>();
          const v = searchVariant(r.items);
          const all = r.items
            .map(i => catalogCard(plugin.pluginId, i, v))
            .filter(c => !seen.has(c.key) && !!seen.add(c.key));
          setVariant(v);
          setResults(all.slice(0, PREVIEW_COUNT));
          setMore(Math.max(0, all.length - PREVIEW_COUNT));
          answered.current = {query: q, cards: all, variant: v, hasMore: r.hasMore};
          recorder.settled(plugin.pluginId, q, all.length > 0);
        }
      } catch {
        if (id === seq.current) {
          setResults([]);
        }
      } finally {
        if (id === seq.current) {
          setPending(false);
        }
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query, plugin.pluginId, recorder]);

  // The query is read when a result is opened, not captured: as a dependency
  // it gave openItem a new identity at every keystroke, and the preview row
  // (and every card in it) was rebuilt for a query nobody had submitted.
  const queryRef = useRef(query);
  queryRef.current = query;
  const openItem = useCallback(
    (card: CardModel) => {
      recorder.submit(plugin.pluginId, queryRef.current);
      onClose();
      onOpenItem(card);
    },
    [onClose, onOpenItem, recorder, plugin.pluginId],
  );
  const openFull = () => {
    const q = query.trim();
    if (q) {
      recorder.submit(plugin.pluginId, query);
    }
    // The preview already has this page on screen: hand it over, or the full
    // search asks the plugin for the same results a second time.
    const page1 = answered.current;
    onOpenFullSearch(query, page1 && page1.query === q && page1.cards.length ? page1 : undefined);
  };

  const label = plugin.name || plugin.pluginId;
  // The outline is a fill one pixel larger behind the bar, not a border:
  // Vega drew a border inset from the background, whose corners then poked
  // out past the rounded outline.
  const barView = (isOpen: boolean) => (
    <View style={[styles.barOutline, isOpen && styles.barOutlineOpen]}>
      <View style={[styles.bar, isOpen && styles.barOpen, {height: barH - 2, paddingHorizontal: barH * 0.28}]}>
        <Icon name="search" size={barH * 0.42} color={isOpen ? 'rgba(242,242,240,0.5)' : 'rgba(242,242,240,0.85)'} />
        <Text
          style={[
            styles.barText,
            !query && (isOpen ? styles.barPlaceholder : styles.barPlaceholderClosed),
            {fontSize: barH * 0.32, marginLeft: barH * 0.2},
          ]}
          numberOfLines={1}>
          {query || `Cerca in ${label}…`}
          {isOpen ? <Text style={styles.caret}>|</Text> : null}
        </Text>
      </View>
    </View>
  );

  return (
    <View
      style={[styles.anchor, {top: L.H * (22 / 1080)}]}
      pointerEvents="box-none"
      // web/spatial.ts: closed, nothing in here takes the arrows.
      {...(kept ? ({dataSet: open ? AWAKE : ASLEEP} as object) : null)}>
      {!open ? <View style={{width: collapsedW}}>{barView(false)}</View> : null}
      {open || leaving || kept ? (
        // Opens out of the bar: a short fade, dropping in a touch. Closing,
        // it fades away over the bar, which is back under it already. Same
        // place in the tree open or leaving, so nothing remounts (the
        // keyboard would take the focus again).
        <FadeIn
          dy={-L.H * 0.012}
          scaleFrom={0.97}
          duration={200}
          feature="quickSearch"
          pointerEvents={open ? 'box-none' : 'none'}
          style={
            open ? undefined : [styles.leaving, {left: Math.round((L.W - expandedW) / 2)}, asleep && {top: -2 * L.H}]
          }>
          <FadeAway away={leaving} onDone={() => setLeaving(false)}>
            {/* No traps while fading away (like PluginNav's !inert): the bar
              underneath has to be able to take the focus back, and a trap
              still mounted at the end of the fade would strand it on the node
              this unmount takes away. */}
            <TVFocusGuideView
              style={[styles.panel, {width: expandedW, padding: pad}]}
              trapFocusLeft={!leaving}
              trapFocusRight={!leaving}
              trapFocusUp={!leaving}
              trapFocusDown={!leaving}>
              <View style={[styles.barRow, {gap: barH * 0.16}]}>
                <View style={styles.flex}>{barView(true)}</View>
                <SquareButton icon="tune" label="Ricerca completa" size={barH} onPress={openFull} />
                <SquareButton icon="close" label="Chiudi ricerca" size={barH} onPress={onClose} />
              </View>
              <View style={{marginTop: L.H * (15 / 1080)}}>
                <OnScreenKeyboard
                  value={query}
                  onChange={setQuery}
                  layout="search"
                  showEnter={false}
                  maxLength={80}
                  width={innerW}
                  keyHeight={L.H * (46 / 1080)}
                  takeFocus={!asleep}
                  focusToken={kbFocus}
                />
              </View>
              <View style={{marginTop: L.H * (19.4 / 1080)}}>
                {/* No spinner: while a new query runs the previous results stay,
                  slightly dimmed, and are replaced when the new ones land. */}
                {pending && !(results && results.length) ? null : results && results.length ? (
                  <View style={pending ? styles.stale : null}>
                    <Results cards={results} variant={variant} width={innerW} maxCardH={L.H * 0.3} onOpen={openItem} />
                    {/* ←/→ stay put here (they used to jump back up into the row),
                        and not while the panel fades away. */}
                    <TVFocusGuideView trapFocusLeft={!leaving} trapFocusRight={!leaving}>
                      <SeeAllButton
                        label={more > 0 ? `Vedi tutti i risultati (+${more})` : 'Vedi tutti i risultati'}
                        fontSize={L.H * (30 / 1080)}
                        onPress={openFull}
                      />
                    </TVFocusGuideView>
                  </View>
                ) : results ? (
                  <Text style={[styles.empty, {fontSize: L.H * 0.02}]}>Nessun risultato per “{query.trim()}”</Text>
                ) : !query && recent.length ? (
                  <RecentRow
                    queries={recent}
                    fontSize={L.H * (15 / 1080)}
                    onPick={q => {
                      // Keyboard first: the chip is about to unmount.
                      setKbFocus(n => n + 1);
                      setQuery(q);
                    }}
                    onClear={() => {
                      setKbFocus(n => n + 1);
                      recentSearches.clear(plugin.pluginId);
                      setRecent([]);
                    }}
                  />
                ) : null}
              </View>
            </TVFocusGuideView>
          </FadeAway>
        </FadeIn>
      ) : null}
    </View>
  );
}

const ASLEEP = {asleep: ''};
const AWAKE = {};

const styles = scaledStyles({
  anchor: {position: 'absolute', left: 0, right: 0, alignItems: 'center'},
  leaving: {position: 'absolute', top: 0},
  panel: {borderRadius: 16, backgroundColor: 'rgba(16,16,24,0.95)'},
  stale: {opacity: 0.55},
  barRow: {flexDirection: 'row', alignItems: 'center'},
  flex: {flex: 1},
  barOutline: {
    padding: 1,
    borderRadius: 10,
    // Closed, on the home, lifted off the page with the app's neutrals
    // (search_bar.dart): surface2 lightened, a brighter outline, icon and
    // hint — not the accent, which means focus. Open, plain again.
    backgroundColor: 'rgba(242,242,240,0.28)',
  },
  barOutlineOpen: {backgroundColor: 'rgba(242,242,240,0.20)'},
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 9,
    backgroundColor: '#2C2C3F',
  },
  barOpen: {backgroundColor: '#1E1E2E'},
  barText: {flex: 1, color: colors.textHigh},
  barPlaceholder: {color: 'rgba(242,242,240,0.4)'},
  barPlaceholderClosed: {color: 'rgba(242,242,240,0.65)'},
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
  resultTitle: {color: '#fff', fontWeight: '700', textAlign: 'center', marginBottom: 12},
  cell: {justifyContent: 'center'},
  empty: {color: colors.textMid, textAlign: 'center', marginVertical: 12},
  seeAll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 22,
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  seeAllOn: {borderRadius: 16, borderWidth: 2, borderColor: colors.primary, backgroundColor: 'rgba(124,106,247,0.18)'},
  recent: {alignItems: 'center'},
  recentTitle: {color: colors.textLow, fontWeight: '700', letterSpacing: 1.2},
  recentWrap: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center'},
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  chipOn: {borderRadius: 999, borderWidth: 2, borderColor: colors.primary, backgroundColor: 'rgba(124,106,247,0.18)'},
});
