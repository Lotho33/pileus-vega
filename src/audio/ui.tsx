// The pieces of the audio pages. They keep a cursor of their own: one view
// holds the native focus for the whole page and the arrows move the cursor in
// JS, so nothing depends on which card the native engine finds nearest while a
// row slides, and Vega and the Samsung web build behave the same.

import React, {memo, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Animated, Easing, Image, Pressable, StyleSheet, View} from 'react-native';
import {TVFocusGuideView, useKeplerBackHandler, useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {Icon, IconName} from '../components/Icon';
import {Text} from '../components/Text';
import {focusSoon, useFocusGate} from '../core/focus';
import {posterSrc} from '../core/images';
import {MotionFeature, motionOn} from '../core/motion';
import type {CatalogItem} from '../gen/media';
import {colors, px, scaledStyles} from '../theme';
import {useAudio} from './controller';
import {audioHistory} from './history';
import {holding, Strip, useStrip} from './strip';
import {AudioTrack, fmtDate, fmtLength, fmtTime, isArtist, itemSubtitle, mixedKinds} from './track';

export type Dir = 'left' | 'right' | 'up' | 'down';
/** The liked songs, opened like any other list. */
export const LIKED_ID = '#liked';
/** Before the id of a playlist kept on mycelium. */
export const PLAYLIST_PREFIX = '#playlist:';

/** Held, the cursor steps this often at most (the remote repeats faster):
 *  through the songs, and across covers and rows as in the film rows. */
const HOLD_STEP_MS = 110;
const HOLD_CARD_MS = 150;
/** A row down: taller than a cover is wide. */
const HOLD_ROW_MS = 210;

/** The page: takes the focus, and hands over arrows, OK and Back. */
export function KeyPage({
  covered,
  label,
  cards,
  onKey,
  onOk,
  onMenu,
  onHold,
  onBack,
  children,
}: {
  /** Something is over the page: keys and focus are its own. */
  covered: boolean;
  /** What the screen reader says of the cursor. */
  label: string;
  /** The cursor is among covers: held, it goes at their pace. */
  cards?: boolean;
  /** `held`: the key is being held down. */
  onKey: (dir: Dir, held: boolean) => void;
  onOk: () => void;
  /** The remote's ☰ key. */
  onMenu?: () => void;
  /** OK held down. Absent where there is no menu: a slow press still opens. */
  onHold?: () => void;
  /** Absent: Back is the host's. */
  onBack?: () => void;
  children: React.ReactNode;
}) {
  const sink = useRef<View>(null);
  const gate = useFocusGate(covered);
  useEffect(() => (covered ? undefined : focusSoon(() => sink.current)), [covered]);
  const down = useRef('');
  const last = useRef(0);
  useTVEventHandler(evt => {
    if (evt.eventType === 'menu' && onMenu && evt.eventKeyAction !== 1) {
      if (!gate()) {
        onMenu();
      }
      return;
    }
    const dir = evt.eventType as Dir;
    if (dir !== 'left' && dir !== 'right' && dir !== 'up' && dir !== 'down') {
      return;
    }
    if (evt.eventKeyAction === 1) {
      down.current = '';
      holding.release();
      return;
    }
    const held = down.current === dir;
    down.current = dir;
    // Rows are taller than covers are wide: the same speed both ways.
    const pace = !cards ? HOLD_STEP_MS : dir === 'up' || dir === 'down' ? HOLD_ROW_MS : HOLD_CARD_MS;
    const since = Date.now() - last.current;
    if (held) {
      holding.heard();
    }
    if (gate() || (held && since < pace)) {
      return;
    }
    last.current = Date.now();
    holding.step(held, since, pace);
    holding.heard();
    onKey(dir, held);
  });
  const back = useKeplerBackHandler();
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const hasBack = !!onBack;
  useEffect(() => {
    if (!hasBack || covered) {
      return;
    }
    const sub = back.addEventListener('hardwareBackPress', () => {
      onBackRef.current?.();
      return true;
    });
    return () => sub.remove();
  }, [back, covered, hasBack]);
  return (
    <TVFocusGuideView
      style={StyleSheet.absoluteFill}
      // Let go before the page above asks for the focus.
      trapFocusLeft={!covered}
      trapFocusRight={!covered}
      trapFocusUp={!covered}
      trapFocusDown={!covered}>
      <Pressable
        ref={sink}
        style={StyleSheet.absoluteFill}
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => !gate() && onOk()}
        onLongPress={onHold && (() => !gate() && onHold())}
      />
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {children}
      </View>
    </TVFocusGuideView>
  );
}

/** An offset that glides to `to` (what an arrow scrolls is a Strip). */
export function useGlide(to: number, ms: number, feature: MotionFeature = 'carouselGlide'): Animated.Value {
  const v = useRef(new Animated.Value(to)).current;
  // Keeps JS up to date on where the native glide is, or a render in the
  // middle of it draws the row back at its start for a frame (Vega).
  useEffect(() => {
    const id = v.addListener(() => {});
    return () => v.removeListener(id);
  }, [v]);
  useEffect(() => {
    if (!motionOn(feature)) {
      v.setValue(to);
      return;
    }
    const a = Animated.timing(v, {
      toValue: to,
      duration: ms,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    a.start();
    return () => a.stop();
  }, [to, v, ms, feature]);
  return v;
}

export const Cover = memo(function Cover({
  uri,
  size,
  round,
  icon = 'note',
  radius = px(12),
}: {
  uri: string;
  size: number;
  round?: boolean;
  icon?: IconName;
  radius?: number;
}) {
  const [failed, setFailed] = useState('');
  const shape = {width: size, height: size, borderRadius: round ? size / 2 : radius};
  return (
    <View style={[styles.cover, shape]}>
      <Icon name={icon} size={size * 0.36} color="rgba(255,255,255,0.35)" />
      {uri && failed !== uri ? (
        <Image
          source={{uri: posterSrc(uri, size, true)}}
          style={[StyleSheet.absoluteFill, shape]}
          resizeMode="cover"
          onError={() => setFailed(uri)}
        />
      ) : null}
    </View>
  );
});

/** The cover of what plays: the next one fades in over it. */
export function PlayingCover({uri, size, icon}: {uri: string; size: number; icon: IconName}) {
  const [under, setUnder] = useState(uri);
  const v = useRef(new Animated.Value(1)).current;
  // Before the paint: the new cover never flashes in whole.
  useLayoutEffect(() => {
    if (uri === under) {
      return;
    }
    if (!motionOn('imageFade')) {
      setUnder(uri);
      return;
    }
    v.setValue(0);
    const a = Animated.timing(v, {toValue: 1, duration: 340, delay: 120, easing: Easing.linear, useNativeDriver: true});
    a.start(({finished}) => finished && setUnder(uri));
    return () => a.stop();
  }, [uri, under, v]);
  return (
    <View style={{width: size, height: size}}>
      <Cover uri={under} size={size} radius={px(18)} icon={icon} />
      {uri !== under ? (
        <Animated.View collapsable={false} style={[StyleSheet.absoluteFill, {opacity: v}]}>
          <Cover uri={uri} size={size} radius={px(18)} icon={icon} />
        </Animated.View>
      ) : null}
    </View>
  );
}

const BARS = [0.45, 0.9, 0.65];
/** The song playing, among others: three bars that move with it, still on pause. */
export function PlayingBars({size, color = colors.primary}: {size: number; color?: string}) {
  const moving = useAudio().playing && motionOn('imageFade');
  const bars = useRef(BARS.map(h => new Animated.Value(h))).current;
  useEffect(() => {
    if (!moving) {
      bars.forEach((b, i) => b.setValue(BARS[i]));
      return;
    }
    const loops = bars.map((b, i) => {
      const to = (v: number, ms: number) =>
        Animated.timing(b, {toValue: v, duration: ms, easing: Easing.inOut(Easing.quad), useNativeDriver: true});
      return Animated.loop(Animated.sequence([to(1, 330 + i * 70), to(0.3, 380 + i * 50)]));
    });
    loops.forEach(l => l.start());
    return () => loops.forEach(l => l.stop());
  }, [bars, moving]);
  return (
    <View style={[styles.bars, {width: size, height: size}]}>
      {bars.map((b, i) => (
        <Animated.View
          key={i}
          collapsable={false}
          // Scaled about its middle: moved down by what it lost, it stands on the floor.
          style={{
            width: size * 0.22,
            height: size,
            borderRadius: 2,
            backgroundColor: color,
            transform: [{translateY: b.interpolate({inputRange: [0, 1], outputRange: [size / 2, 0]})}, {scaleY: b}],
          }}
        />
      ))}
    </View>
  );
}

export function ItemCover({item, size, radius}: {item: CatalogItem; size: number; radius?: number}) {
  if (item.id === LIKED_ID) {
    return (
      <View style={[styles.cover, styles.liked, {width: size, height: size, borderRadius: radius ?? px(12)}]}>
        <Icon name="heart" size={size * 0.42} color="#fff" />
      </View>
    );
  }
  return (
    <Cover
      uri={item.posterUrl}
      size={size}
      radius={radius}
      round={isArtist(item)}
      icon={item.mediaType === 'podcast' ? 'mic' : 'note'}
    />
  );
}

// ── rows of covers ─────────────────────────────────────────────────────────

export interface Shelf {
  id: string;
  title: string;
  items: CatalogItem[];
  /** On its way: grey tiles, skipped by the cursor. */
  loading?: boolean;
  /** How far each item was listened to, by id (0..1). */
  progress?: Record<string, number>;
  onOpen: (item: CatalogItem, among: CatalogItem[]) => void;
  /** "Rimuovi dagli ascoltati di recente". */
  forget?: (item: CatalogItem) => void;
  /** Each card says what it is; undefined: when they differ. */
  kinds?: boolean;
}

const showsKinds = (s: Shelf) => s.kinds ?? mixedKinds(s.items);

/** A card out loud: its title and the line under it. */
export const spoken = (s: Shelf, i: CatalogItem) =>
  [i.title, itemSubtitle(i, showsKinds(s))].filter(Boolean).join(', ');

const usable = (s: Shelf) => !s.loading && s.items.length > 0;

/** Where the cursor is among `shelves`: each row remembers its card. */
export function useShelfCursor(shelves: Shelf[]) {
  const [, redraw] = useState(0);
  const at = useRef({id: '', cols: {} as Record<string, number>}).current;
  const found = shelves.findIndex(s => s.id === at.id && usable(s));
  const row = found >= 0 ? found : shelves.findIndex(usable);
  const shelf: Shelf | undefined = shelves[row];
  const colOf = (s: Shelf) => Math.min(at.cols[s.id] ?? 0, Math.max(0, s.items.length - 1));
  // Two quick presses can come before a render: the second starts from here.
  const now = useRef({shelves, row});
  now.current = {shelves, row};
  /** false: there's nothing on that side. */
  const move = (dir: Dir): boolean => {
    const {shelves: all, row: r} = now.current;
    const cur = all[r];
    if (!cur) {
      return false;
    }
    if (dir === 'left' || dir === 'right') {
      const to = colOf(cur) + (dir === 'right' ? 1 : -1);
      if (to < 0 || to >= cur.items.length) {
        return dir === 'right';
      }
      at.cols[cur.id] = to;
      at.id = cur.id;
    } else {
      const step = dir === 'down' ? 1 : -1;
      let to = r + step;
      while (all[to] && !usable(all[to])) {
        to += step;
      }
      if (!all[to]) {
        return dir === 'down';
      }
      at.id = all[to].id;
      now.current.row = to;
    }
    redraw(n => n + 1);
    return true;
  };
  return {
    row,
    colOf,
    move,
    shelf,
    item: shelf ? shelf.items[colOf(shelf)] : undefined,
    open: () => {
      const s = now.current.shelves[now.current.row];
      const item = s?.items[colOf(s)];
      if (item) {
        s.onOpen(item, s.items);
      }
    },
  };
}

/** Cards kept in view beyond the cursor. */
const edgeMargin = (fit: number) => (fit > 2 ? 1 : 0);

/** First card in view once the cursor is on `col`: the row stays still until
 *  the cursor is a card from its edge (pileus-player's edgeScrollFirst). */
export function firstInView(first: number, col: number, fit: number, count: number): number {
  if (count <= fit) {
    return 0;
  }
  const margin = edgeMargin(fit);
  const next = col < first + margin ? col - margin : col > first + fit - 1 - margin ? col - fit + 1 + margin : first;
  return Math.max(0, Math.min(next, count - fit));
}

const COVER = px(224);
const STRIDE = COVER + px(26);
const ROW_H = px(384);
const PAD = px(56);
/** Rows drawn on each side of the one the cursor is on, at most. */
const ROWS_KEPT = 8;
/** Between a row built ahead and the next, and after a step. */
const ROW_AHEAD_MS = 350;

/** How many of `all` cards to draw: a row that comes in under a held arrow
 *  is still off screen, and building it at once held the glide up. */
function useBitByBit(all: number, whole: boolean): number {
  const [n, setN] = useState(whole ? all : 0);
  useEffect(() => {
    if (n >= all) {
      return;
    }
    const t = setTimeout(() => setN(n + 2), 30);
    return () => clearTimeout(t);
  }, [n, all]);
  return n >= all ? Infinity : n;
}

/** The rows to draw (by id): the ones by `row`, and further ones built while
 *  nothing moves. Building and dropping a row at each step of a held arrow
 *  was most of its jerks on the Samsung (frames of 100-240 ms). */
function useRowsAhead(shelves: Shelf[], row: number): Set<string> {
  const [, redraw] = useState(0);
  const kept = useRef(new Set<string>()).current;
  shelves.forEach((s, i) => {
    if (i >= row - 1 && i <= row + 2) {
      kept.add(s.id);
    } else if (Math.abs(i - row) > ROWS_KEPT) {
      kept.delete(s.id);
    }
  });
  const near = shelves.slice(Math.max(0, row - ROWS_KEPT), row + ROWS_KEPT + 1);
  const next = (shelves.slice(row, row + ROWS_KEPT + 1).find(s => !kept.has(s.id)) ?? near.find(s => !kept.has(s.id)))
    ?.id;
  useEffect(() => {
    if (next === undefined) {
      return;
    }
    const t = setInterval(() => {
      if (!holding.held) {
        clearInterval(t);
        kept.add(next);
        redraw(n => n + 1);
      }
    }, ROW_AHEAD_MS);
    return () => clearInterval(t);
  }, [next, row, kept]);
  return kept;
}

export function Shelves({
  shelves,
  cursor,
  active,
  width,
}: {
  shelves: Shelf[];
  cursor: {row: number; colOf: (s: Shelf) => number};
  /** The cursor is in the rows (not on the buttons above). */
  active: boolean;
  width: number;
}) {
  // Two rows fit: the last ones stay together, with no void under them.
  const row = Math.max(0, Math.min(cursor.row, shelves.length - 2));
  const y = useStrip({stride: ROW_H, lead: row, max: Math.max(0, shelves.length - 2)});
  const size = useMemo(() => ({height: shelves.length * ROW_H}), [shelves.length]);
  const drawn = useRowsAhead(shelves, row);
  // The rows there from the start come whole, the later ones bit by bit.
  const opened = useRef(false);
  useEffect(() => {
    opened.current = true;
  }, []);
  return (
    <View style={styles.window}>
      <Strip glide={y} vertical style={size}>
        {shelves.map((s, i) =>
          !drawn.has(s.id) ? null : (
            <View key={s.id} style={[styles.row, {top: i * ROW_H}]}>
              <ShelfRow
                shelf={s}
                col={cursor.colOf(s)}
                active={active && i === cursor.row}
                width={width}
                whole={!opened.current}
              />
            </View>
          ),
        )}
      </Strip>
    </View>
  );
}

const ShelfRow = memo(
  function ShelfRow({
    shelf,
    col,
    active,
    width,
    whole,
  }: {
    shelf: Shelf;
    col: number;
    active: boolean;
    width: number;
    whole: boolean;
  }) {
    const fit = Math.max(1, Math.floor((width - PAD) / STRIDE));
    const first = useRef(0);
    const count = shelf.items.length;
    const lead = (first.current = firstInView(first.current, col, fit, count));
    const [, redraw] = useState(0);
    const x = useStrip(
      {
        stride: STRIDE,
        lead,
        max: Math.max(0, count - fit),
        view: {fit, margin: edgeMargin(fit), focus: col},
      },
      f => {
        first.current = f;
        redraw(n => n + 1);
      },
    );
    const size = useMemo(() => [styles.strip, {width: PAD * 2 + count * STRIDE}], [count]);
    const drawn = useBitByBit(fit + 3, whole);
    const kinds = useMemo(() => showsKinds(shelf), [shelf]);
    return (
      <>
        <Text style={styles.shelfTitle} numberOfLines={1}>
          {shelf.title}
        </Text>
        <Strip glide={x} style={size}>
          {shelf.loading
            ? Array.from({length: fit}, (_, i) => (
                <View key={i} style={[styles.card, {left: PAD + i * STRIDE}]}>
                  <View style={[styles.cover, styles.pending]} />
                </View>
              ))
            : shelf.items.map((item, i) =>
                i < lead - 2 || i > lead + fit + 2 || i >= lead + drawn ? null : (
                  <View key={`${item.id}:${i}`} style={[styles.card, {left: PAD + i * STRIDE}]}>
                    <Card item={item} on={active && i === col} progress={shelf.progress?.[item.id]} kinds={kinds} />
                  </View>
                ),
              )}
        </Strip>
      </>
    );
  },
  (a, b) =>
    a.col === b.col &&
    a.active === b.active &&
    a.width === b.width &&
    a.shelf.loading === b.shelf.loading &&
    a.shelf.title === b.shelf.title &&
    a.shelf.items === b.shelf.items &&
    a.shelf.progress === b.shelf.progress,
);

const Card = memo(function Card({
  item,
  on,
  progress,
  kinds,
}: {
  item: CatalogItem;
  on: boolean;
  progress?: number;
  kinds: boolean;
}) {
  const artist = isArtist(item);
  return (
    <>
      <View>
        <ItemCover item={item} size={COVER} />
        {on ? <View style={[styles.ring, {borderRadius: artist ? COVER : px(16)}]} /> : null}
      </View>
      {progress !== undefined ? (
        <View style={styles.track}>
          <View style={[styles.done, {width: COVER * Math.min(1, progress)}]} />
        </View>
      ) : null}
      <Text style={[styles.cardTitle, on && styles.lit, artist && styles.centered]} numberOfLines={1}>
        {item.title}
      </Text>
      <Text style={[styles.cardSub, artist && styles.centered]} numberOfLines={1}>
        {itemSubtitle(item, kinds)}
      </Text>
    </>
  );
});

// ── songs or episodes one under the other ──────────────────────────────────

const TRACK_H = px(92);

/** The cursor is the fourth in view. A held arrow let go may leave the list up
 *  to two songs further ([off]): held to one place, it turned back to it. */
export interface ListPlace {
  at: number;
  off: number;
}
export const listView = (at: number) => ({fit: 7, margin: 1, focus: at});

/** The first song in view with the cursor on `at`. */
export function listLead(p: ListPlace, at: number, max: number): number {
  // Going on the same way the cursor takes its place again first, and the
  // list has all its room to stop in.
  const by = at - p.at;
  p.at = at;
  p.off = by * p.off > 0 ? Math.sign(p.off) * Math.max(0, Math.abs(p.off) - Math.abs(by)) : p.off;
  return Math.max(0, Math.min(at - 3 + p.off, max));
}

/** Let go, the list stopped with `f` first. */
export function listStopped(p: ListPlace, f: number, max: number) {
  const still = Math.max(0, Math.min(p.at - 3, max)) === f;
  p.off = still ? 0 : Math.max(-2, Math.min(2, f - (p.at - 3)));
}

export function TrackList({
  tracks,
  at,
  active,
  height,
}: {
  tracks: AudioTrack[];
  at: number;
  active: boolean;
  height: number;
}) {
  const playing = useAudio().track;
  const fit = Math.max(1, Math.floor(height / TRACK_H));
  const max = Math.max(0, tracks.length - fit);
  const place = useRef<ListPlace>({at, off: 0}).current;
  const [, redraw] = useState(0);
  const lead = listLead(place, at, max);
  const y = useStrip({stride: TRACK_H, lead, max, view: listView(at)}, f => {
    listStopped(place, f, max);
    redraw(n => n + 1);
  });
  const size = useMemo(() => ({height: tracks.length * TRACK_H}), [tracks.length]);
  return (
    <View style={[styles.window, {height}]}>
      <Strip glide={y} vertical style={size}>
        {tracks.map((t, i) =>
          i < lead - 3 || i > lead + fit + 3 ? null : (
            <View key={`${t.id}:${i}`} style={[styles.trackSlot, {top: i * TRACK_H}]}>
              <TrackRow
                t={t}
                on={active && i === at}
                playing={playing?.id === t.id && playing.pluginId === t.pluginId}
              />
            </View>
          ),
        )}
      </Strip>
    </View>
  );
}

const TrackRow = memo(function TrackRow({t, on, playing}: {t: AudioTrack; on: boolean; playing: boolean}) {
  const heard = t.podcast ? audioHistory.position(t.pluginId, t.id) : null;
  const line = t.podcast
    ? [
        fmtDate(t.airDate),
        heard?.done ? 'Ascoltato' : heard ? `Restano ${fmtLength(heard.total - heard.at)}` : fmtLength(t.duration),
      ]
        .filter(Boolean)
        .join(' · ')
    : t.subtitle;
  return (
    <View style={[styles.trackRow, on && styles.trackOn]}>
      <Cover uri={t.cover} size={px(66)} radius={px(6)} icon={t.podcast ? 'mic' : 'note'} />
      <View style={styles.trackText}>
        <Text style={[styles.trackTitle, playing && styles.playing]} numberOfLines={1}>
          {t.title}
        </Text>
        <Text style={styles.trackSub} numberOfLines={1}>
          {line}
        </Text>
      </View>
      {playing ? (
        <PlayingBars size={px(26)} />
      ) : !t.podcast && t.duration ? (
        <Text style={styles.trackSub}>{fmtTime(t.duration)}</Text>
      ) : null}
      {/* → opens the menu: said by the row the cursor is on. */}
      <View style={styles.trackMore}>{on ? <Icon name="more" size={px(30)} color={colors.textHigh} /> : null}</View>
    </View>
  );
});

// ── buttons ────────────────────────────────────────────────────────────────

export interface PageButton {
  id: string;
  icon?: IconName;
  label: string;
  /** Only the icon is drawn. */
  round?: boolean;
  big?: boolean;
  /** Switched on (shuffle, the heart). */
  lit?: boolean;
  disabled?: boolean;
  onPress: () => void;
}

export function ButtonBar({buttons, at, center}: {buttons: PageButton[]; at: number; center?: boolean}) {
  return (
    <View style={[styles.bar, center && styles.barCenter]}>
      {buttons.map((b, i) => {
        const on = i === at;
        const color = on ? colors.bg : b.disabled ? colors.textLow : b.lit ? colors.primary : colors.textHigh;
        return (
          <View key={b.id} style={[styles.button, b.round && styles.round, b.big && styles.big, on && styles.buttonOn]}>
            {b.icon ? <Icon name={b.icon} size={px(b.big ? 56 : b.round ? 42 : 34)} color={color} /> : null}
            {b.round && b.icon ? null : (
              <Text style={[styles.buttonText, !!b.icon && styles.afterIcon, {color}]}>{b.label}</Text>
            )}
          </View>
        );
      })}
    </View>
  );
}

/** The cover, stretched over the page and darkened: small, so it blurs by itself. */
export const Backdrop = memo(function Backdrop({uri}: {uri: string}) {
  return (
    <View style={[StyleSheet.absoluteFill, styles.backdrop]} pointerEvents="none">
      {uri ? (
        <Image source={{uri: posterSrc(uri, px(80), true)}} style={StyleSheet.absoluteFill} resizeMode="cover" />
      ) : null}
      <View style={[StyleSheet.absoluteFill, styles.veil]} />
    </View>
  );
});

export function Message({text, button}: {text: string; button?: string}) {
  return (
    <View style={styles.message}>
      <Text style={styles.messageText}>{text}</Text>
      {button ? <ButtonBar buttons={[{id: 'b', label: button, onPress: () => {}}]} at={0} center /> : null}
    </View>
  );
}

const styles = scaledStyles({
  cover: {backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden'},
  pending: {width: 224, height: 224, borderRadius: 12, backgroundColor: colors.surface},
  liked: {backgroundColor: '#5B45D9'},
  window: {flex: 1, overflow: 'hidden'},
  row: {position: 'absolute', left: 0, right: 0, height: 384},
  strip: {position: 'absolute', top: 58, left: 0, height: 326},
  shelfTitle: {color: colors.textHigh, fontSize: 28, fontWeight: '700', marginLeft: 56, marginRight: 56},
  card: {position: 'absolute', top: 0, width: 224},
  ring: {position: 'absolute', left: -6, right: -6, top: -6, bottom: -6, borderWidth: 5, borderColor: colors.textHigh},
  track: {height: 5, marginTop: 8, backgroundColor: colors.surface2},
  done: {height: 5, backgroundColor: colors.primary},
  cardTitle: {color: colors.textMid, fontSize: 22, fontWeight: '700', marginTop: 12},
  cardSub: {color: 'rgba(255,255,255,0.5)', fontSize: 19},
  lit: {color: colors.textHigh},
  centered: {textAlign: 'center'},
  trackSlot: {position: 'absolute', left: 0, right: 0, height: 92},
  trackRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 3,
    paddingHorizontal: 14,
    borderRadius: 10,
  },
  trackOn: {backgroundColor: 'rgba(255,255,255,0.18)'},
  trackText: {flex: 1, marginLeft: 18, marginRight: 14},
  trackTitle: {color: colors.textHigh, fontSize: 24, fontWeight: '700'},
  trackSub: {color: colors.textMid, fontSize: 20},
  playing: {color: colors.primary},
  trackMore: {width: 40, alignItems: 'flex-end'},
  bars: {flexDirection: 'row', justifyContent: 'space-between', overflow: 'hidden'},
  bar: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center'},
  barCenter: {justifyContent: 'center'},
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 62,
    paddingHorizontal: 26,
    marginRight: 14,
    marginBottom: 12,
    borderRadius: 31,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  round: {minWidth: 72, height: 72, paddingHorizontal: 14, borderRadius: 36, backgroundColor: 'transparent'},
  big: {width: 92, height: 92, borderRadius: 46},
  buttonOn: {backgroundColor: colors.textHigh},
  buttonText: {fontSize: 23, fontWeight: '700'},
  afterIcon: {marginLeft: 10},
  backdrop: {backgroundColor: colors.bg},
  veil: {backgroundColor: 'rgba(13,13,26,0.82)'},
  message: {...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', padding: 80},
  messageText: {color: colors.textMid, fontSize: 26, textAlign: 'center', marginBottom: 28},
});
