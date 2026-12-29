// D-pad on-screen keyboard, port of pileus-player's on_screen_keyboard.dart.
// Vega's system keyboard covers the whole screen (live search results can't
// show under it), so every field in the app types through this instead.
// Spatial focus between keys is left to the native focus engine, except at
// a row's ends: right from the last key wraps to the first, left from the
// first to the last.

import React, {memo, useCallback, useEffect, useRef, useState} from 'react';
import {Animated, Platform, Pressable, View, findNodeHandle} from 'react-native';
import {useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {FocusTint, useFocusScale} from './Motion';
import {Icon} from './Icon';
import {Text} from './Text';
import {focusSoon, requestFocus} from '../core/focus';
import {useLowPower} from '../core/lowPower';
import {colors, px, scaledStyles} from '../theme';

const ENTRY_KEY_MS = 150;

export type KeyboardLayout =
  /** Letters with shift + a 123 symbols layer, for free text. */
  | 'text'
  /** Letters locked to caps, no shift (search is case-insensitive). */
  | 'search'
  /** Digits first, lowercase, . - : / — host/IP/URL. */
  | 'host'
  /** 0-9 + A-Z only — the Mycelium pairing code. */
  | 'code'
  /** Phone keypad — profile PIN. */
  | 'digits';

const BACKSPACE = '⌫';
const SPACE = 'Spazio';
const ENTER = 'Invio';
const SHIFT = '⇧';
const SYMBOLS = '123';
const LETTERS = 'ABC';
const SPECIAL = new Set([BACKSPACE, SPACE, ENTER, SHIFT, SYMBOLS, LETTERS]);
const FOCUS_SCALE = 1.06;

interface KeyDef {
  label: string;
  flex: number;
}

const chars = (s: string, upper = false): KeyDef[] =>
  s.split('').map(c => ({label: upper ? c.toUpperCase() : c, flex: 1}));
const special = (label: string, flex: number): KeyDef => ({label, flex});

export function keyboardRows(
  layout: KeyboardLayout,
  opts: {shift: boolean; symbols: boolean; showEnter: boolean},
): KeyDef[][] {
  const enter = (flex: number) => (opts.showEnter ? [special(ENTER, flex)] : []);
  switch (layout) {
    case 'digits':
      return [chars('123'), chars('456'), chars('789'), [special(BACKSPACE, 1), ...chars('0'), ...enter(1)]];
    case 'code':
      return [
        chars('1234567890'),
        chars('ABCDEFG'),
        chars('HIJKLMN'),
        chars('OPQRSTU'),
        chars('VWXYZ'),
        [special(BACKSPACE, 3), ...enter(3)],
      ];
    case 'host':
      return [
        chars('1234567890'),
        chars('abcdefghij'),
        chars('klmnopqrst'),
        chars('uvwxyz'),
        [...chars('.-:/'), special(BACKSPACE, 2), ...enter(2)],
      ];
    default:
      if (opts.symbols) {
        return [
          chars('1234567890'),
          chars('-_.,:;!?'),
          chars('@#$%&*+='),
          chars('()[]{}/\\'),
          [special(LETTERS, 3), special(BACKSPACE, 3), ...enter(3)],
          [special(SPACE, 7)],
        ];
      }
      {
        const upper = layout === 'search' || opts.shift;
        return [
          chars('abcdefg', upper),
          chars('hijklmn', upper),
          chars('opqrstu', upper),
          chars('vwxyz', upper),
          [
            ...(layout === 'search' ? [] : [special(SHIFT, 2)]),
            special(SYMBOLS, 2),
            special(BACKSPACE, 2),
            ...enter(2),
          ],
          [special(SPACE, 7)],
        ];
      }
  }
}

interface KeyApi {
  setRef: (row: number, col: number, v: View | null) => void;
  focus: (row: number, col: number) => void;
  blur: (row: number, col: number) => void;
  press: (label: string) => void;
}

interface KeyProps {
  label: string;
  flex: number;
  active: boolean;
  focusable: boolean;
  preferred: boolean;
  height: number;
  /** Space between keys: the focused key may grow into half of it. */
  gap: number;
  row: number;
  col: number;
  /** The same object on every render, so memo(Key) skips untouched keys. */
  api: KeyApi;
  /** Wrap-around targets at a row's ends (node handles). */
  nextFocusLeft?: number;
  nextFocusRight?: number;
}

const Key = memo(function Key({
  label,
  flex,
  active,
  focusable,
  preferred,
  height,
  gap,
  row,
  col,
  api,
  nextFocusLeft,
  nextFocusRight,
}: KeyProps) {
  const ref = useCallback((v: View | null) => api.setRef(row, col, v), [api, row, col]);
  const [focused, setFocused] = useState(false);
  const [width, setWidth] = useState(0);
  const isSpecial = SPECIAL.has(label);
  // No zoom under Hardware modesto: nothing to measure the key for.
  const light = useLowPower();
  // AppScale.focusScaleIcon (1.06), but growing into less than a third of
  // the gap on each side: keys stretch with the keyboard (≈250 px each on
  // the full search page), and a fixed scale made the focused key overlap
  // its neighbours — under the right/lower ones, which draw later.
  const scale = width > 0 ? Math.min(FOCUS_SCALE, 1 + (0.6 * gap) / width, 1 + (0.6 * gap) / height) : 1;
  // Wide keys show focus with the border only, as in Flutter. The wrapper
  // takes the key's place in the row (flex) and carries the eased zoom.
  const zoom = useFocusScale(focused && flex === 1, scale);
  return (
    <Animated.View collapsable={false} style={{flex, height, transform: [{scale: zoom}]}}>
      <Pressable
        ref={ref}
        focusable={focusable}
        hasTVPreferredFocus={preferred}
        {...({nextFocusLeft, nextFocusRight} as object)}
        accessibilityLabel={label}
        onFocus={() => {
          setFocused(true);
          api.focus(row, col);
        }}
        onBlur={() => {
          setFocused(false);
          api.blur(row, col);
        }}
        onPress={() => api.press(label)}
        onLayout={
          light
            ? undefined
            : e => {
                // Whole pixels: sub-pixel jitter as the page below fills in redrew
                // every key for a width that only caps the focus scale.
                const w = Math.round(e.nativeEvent.layout.width);
                setWidth(old => (old === w ? old : w));
              }
        }
        style={[styles.key, styles.fill, active && styles.keyActive]}>
        <FocusTint on={focused} inset={px(3.2)} style={styles.keyFocused} />
        {/* on_screen_keyboard.dart: letters 20 and special keys 21 (w600) on a 46 key. */}
        {label === BACKSPACE ? (
          // As an icon: no font on the 2018 Samsung TVs has the ⌫ glyph.
          <Icon name="backspace" size={height * 0.5} color="#fff" />
        ) : (
          <Text style={[styles.label, {fontSize: height * (isSpecial ? 0.456 : 0.435)}, isSpecial && styles.special]}>
            {label}
          </Text>
        )}
      </Pressable>
    </Animated.View>
  );
});

export function OnScreenKeyboard({
  value,
  onChange,
  layout,
  onSubmit,
  showEnter = true,
  maxLength,
  focusable = true,
  takeFocus = false,
  focusToken = 0,
  onKeyFocus,
  keyHeight = px(60),
  width,
}: {
  value: string;
  onChange: (v: string) => void;
  layout: KeyboardLayout;
  onSubmit?: () => void;
  showEnter?: boolean;
  maxLength?: number;
  focusable?: boolean;
  /** First key grabs focus on mount. */
  takeFocus?: boolean;
  /** A new value moves focus to the first key. */
  focusToken?: number;
  /** A key got focus (row index), e.g. to know focus is in the keyboard. */
  onKeyFocus?: (row: number) => void;
  keyHeight?: number;
  width: number;
}) {
  const [shift, setShift] = useState(false);
  const [symbols, setSymbols] = useState(false);
  // After a layer switch the keys remount; land on the control row near
  // the toggle just pressed instead of the first key.
  const [land, setLand] = useState<{row: number; col: number} | null>(takeFocus ? {row: 0, col: 0} : null);
  const rows = keyboardRows(layout, {shift, symbols, showEnter});
  const refs = useRef(new Map<string, View>());
  // Each row's first and last key, as node handles once mounted: the
  // wrap-around targets. Shift keeps the same keys; a layer switch remounts.
  const shape = rows.map(r => r.length).join(',');
  const [ends, setEnds] = useState<{first: number; last: number}[]>([]);
  useEffect(() => {
    const lens = shape.split(',').map(Number);
    const handle = (k: string) => findNodeHandle(refs.current.get(k) ?? null) ?? 0;
    setEnds(lens.map((n, r) => ({first: handle(`${r}:0`), last: handle(`${r}:${n - 1}`)})));
  }, [shape, symbols]);

  useEffect(() => {
    if (!land) {
      return;
    }
    return focusSoon(() => refs.current.get(`${land.row}:${land.col}`) ?? refs.current.get('0:0'));
  }, [land]);
  useEffect(() => {
    if (focusToken) {
      // From the letters again, as when it was just opened.
      setSymbols(false);
      return focusSoon(() => refs.current.get('0:0'));
    }
  }, [focusToken]);

  const put = (next: string) => onChange(maxLength ? next.slice(0, maxLength) : next);

  const press = (label: string) => {
    switch (label) {
      case BACKSPACE:
        onChange(Array.from(value).slice(0, -1).join(''));
        return;
      case SPACE:
        put(value + ' ');
        return;
      case ENTER:
        onSubmit?.();
        return;
      case SHIFT:
        setShift(s => !s);
        return;
      case SYMBOLS:
      case LETTERS: {
        const toSymbols = label === SYMBOLS;
        setSymbols(toSymbols);
        const next = keyboardRows(layout, {shift, symbols: toSymbols, showEnter});
        // Land on the toggle just pressed, read off the row's real labels:
        // the control row's columns are not fixed ('search' has no ⇧, so its
        // row is [123, ⌫] and col 1 would be Backspace).
        const ctrl = next[next.length - 2];
        const toggle = toSymbols ? LETTERS : SYMBOLS;
        setLand({row: next.length - 2, col: ctrl.findIndex(k => k.label === toggle)});
        return;
      }
      default:
        put(value + label);
    }
  };

  // Read through a ref: the keys get one stable api (see KeyApi), and a
  // typed letter redraws the text field, not the 40 keys.
  const live = useRef({press, onKeyFocus});
  live.current = {press, onKeyFocus};
  /** The key with the focus. */
  const on = useRef<{r: number; c: number; since: number} | null>(null);
  const [api] = useState<KeyApi>(() => ({
    setRef: (r, c, v) => {
      if (v) {
        refs.current.set(`${r}:${c}`, v);
      } else {
        refs.current.delete(`${r}:${c}`);
      }
    },
    focus: (r, c) => {
      on.current = {r, c, since: Date.now()};
      live.current.onKeyFocus?.(r);
    },
    blur: (r, c) => {
      if (on.current?.r === r && on.current.c === c) {
        on.current = null;
      }
    },
    press: label => live.current.press(label),
  }));

  // Vega honours nextFocusRight at the end of a row, but not nextFocusLeft at
  // its start: ← stayed on the first key. `since`: the ← that brought the focus
  // here can be heard after it, and is not another one.
  useTVEventHandler((evt: {eventType: string; eventKeyAction?: number}) => {
    const key = on.current;
    if (Platform.OS === 'web' || evt.eventType !== 'left' || evt.eventKeyAction === 1 || !key) {
      return;
    }
    const last = rows[key.r]?.length - 1;
    if (key.c === 0 && last > 0 && Date.now() - key.since > ENTRY_KEY_MS) {
      requestFocus(refs.current.get(`${key.r}:${last}`));
    }
  });

  // Flutter pads each key 6 left/right and each row 3 above/below (on a 46
  // key): 12 between keys, 6 between rows.
  const gap = keyHeight * 0.26;
  const rowGap = keyHeight * 0.13;
  return (
    <View style={{width, gap: rowGap}}>
      {rows.map((row, r) => (
        // The layer is part of the key so a switch remounts (and re-runs
        // hasTVPreferredFocus); shift keeps the same keys mounted.
        <View key={`${symbols ? 's' : 'l'}${r}`} style={[styles.row, {gap}]}>
          {row.map((def, c) => (
            <Key
              key={c}
              row={r}
              col={c}
              api={api}
              label={def.label}
              flex={def.flex}
              active={def.label === SHIFT && shift}
              focusable={focusable}
              preferred={focusable && land?.row === r && land.col === c}
              height={keyHeight}
              gap={gap}
              nextFocusLeft={row.length > 1 && c === 0 ? ends[r]?.last || undefined : undefined}
              nextFocusRight={row.length > 1 && c === row.length - 1 ? ends[r]?.first || undefined : undefined}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = scaledStyles({
  row: {flexDirection: 'row', justifyContent: 'center'},
  key: {
    alignItems: 'center',
    justifyContent: 'center',
    // Radius 8 and a 1.6 focus border on the 540 canvas (×2).
    borderRadius: 16,
    borderWidth: 3.2,
    borderColor: 'transparent',
    backgroundColor: colors.surface2,
  },
  keyActive: {backgroundColor: 'rgba(124,106,247,0.35)'},
  keyFocused: {borderColor: colors.primary, borderWidth: 3.2, borderRadius: 16},
  fill: {flex: 1},
  label: {color: '#fff'},
  special: {fontWeight: '600'},
});
