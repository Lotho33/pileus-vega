// Right-side filter drawer of the full search, port of filter_panel.dart.
// Focus is trapped inside while it's open; Back closes it (SearchScreen).
//
// D-pad as on Android TV (panelMove in filters.ts): ↑/↓ from filter to filter,
// ←/→ through one filter's options. Every control traps the native engine's
// own moves, which went by screen position — ↓ walked chip by chip down the
// genre list, a dozen presses before reaching the year.

import React, {forwardRef, useCallback, useEffect, useRef, useState} from 'react';
import {Animated, Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {FadeIn, FocusTint, useFocusScale, usePresenceLeaving} from '../components/Motion';
import {Text} from '../components/Text';
import {TVFocusGuideView, useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {Icon} from '../components/Icon';
import {focusSoon, requestFocus} from '../core/focus';
import type {SearchFilter} from '../gen/media';
import {colors, px, scaledStyles} from '../theme';
import {
  ActiveFilters,
  controlCount,
  multiValues,
  PanelPos,
  panelMove,
  rangeState,
  rangeValue,
  toggleMulti,
} from './filters';

/** Registers a control at (row, col) and reports when it takes focus. */
interface Slots {
  ref: (row: number, col: number) => (v: View | null) => void;
  focused: (row: number, col: number) => void;
}

const Chip = forwardRef<View, {label: string; selected: boolean; onPress: () => void; onFocused?: () => void}>(
  function Chip({label, selected, onPress, onFocused}, ref) {
    const [focused, setFocused] = useState(false);
    const zoom = useFocusScale(focused, 1.05);
    // Traps every direction: the panel moves focus itself (panelMove). Not
    // while it fades out — the search screen's refocus has to be able to get
    // out before the unmount at POPUP_OUT_MS takes the focused node with it.
    const trap = !usePresenceLeaving();
    return (
      <TVFocusGuideView trapFocusUp={trap} trapFocusDown={trap} trapFocusLeft={trap} trapFocusRight={trap}>
        <Animated.View collapsable={false} style={{transform: [{scale: zoom}]}}>
          <Pressable
            ref={ref}
            accessibilityLabel={label}
            onFocus={() => {
              setFocused(true);
              onFocused?.();
            }}
            onBlur={() => {
              setFocused(false);
            }}
            onPress={onPress}
            style={[styles.chip, selected && styles.chipSelected]}>
            <FocusTint on={focused} inset={px(2)} style={styles.chipFocused} />
            <Text style={[styles.chipText, (selected || focused) && styles.chipTextOn]}>{label}</Text>
          </Pressable>
        </Animated.View>
      </TVFocusGuideView>
    );
  },
);

function Stepper({
  label,
  value,
  onStep,
  slots,
  row,
  col,
}: {
  label?: string;
  value: string;
  onStep: (dir: -1 | 1) => void;
  slots: Slots;
  row: number;
  /** Column of its "−"; "+" is the next one. */
  col: number;
}) {
  return (
    <View style={styles.stepper}>
      {label ? <Text style={styles.stepLabel}>{label}</Text> : null}
      <Chip
        ref={slots.ref(row, col)}
        label="−"
        selected={false}
        onPress={() => onStep(-1)}
        onFocused={() => slots.focused(row, col)}
      />
      <Text style={styles.stepValue}>{value}</Text>
      <Chip
        ref={slots.ref(row, col + 1)}
        label="+"
        selected={false}
        onPress={() => onStep(1)}
        onFocused={() => slots.focused(row, col + 1)}
      />
    </View>
  );
}

function FilterBody({
  f,
  value,
  onApply,
  slots,
  row,
}: {
  f: SearchFilter;
  value: string | undefined;
  onApply: (v: string) => void;
  slots: Slots;
  row: number;
}) {
  switch (f.type) {
    case 'select':
      return (
        <View style={styles.wrap}>
          {f.options.map((o, i) => (
            <Chip
              key={o.id}
              ref={slots.ref(row, i)}
              label={o.label}
              selected={value === o.id}
              onPress={() => onApply(value === o.id ? '' : o.id)}
              onFocused={() => slots.focused(row, i)}
            />
          ))}
        </View>
      );
    case 'multiselect': {
      const sel = multiValues(value);
      return (
        <View style={styles.wrap}>
          {f.options.map((o, i) => (
            <Chip
              key={o.id}
              ref={slots.ref(row, i)}
              label={o.label}
              selected={sel.includes(o.id)}
              onPress={() => onApply(toggleMulti(value, o.id))}
              onFocused={() => slots.focused(row, i)}
            />
          ))}
        </View>
      );
    }
    case 'bool': {
      const on = value === 'true';
      return (
        <Chip
          ref={slots.ref(row, 0)}
          label={on ? 'Attivo' : 'Non attivo'}
          selected={on}
          onPress={() => onApply(on ? '' : 'true')}
          onFocused={() => slots.focused(row, 0)}
        />
      );
    }
    case 'number': {
      const maxYear = new Date().getFullYear();
      const cur = value ? parseInt(value, 10) : NaN;
      const has = Number.isFinite(cur);
      // A step clamped at the ceiling or the floor lands on the value already
      // on screen: reporting it as a change would fire a whole search per
      // repeat of a held D-pad key (the search screen searches every filter
      // change at 0 ms), for a value that never moved.
      const step = (d: -1 | 1) => {
        const next = String(Math.min(maxYear, Math.max(1900, (has ? cur : maxYear) + d)));
        if (next !== (value ?? '')) {
          onApply(next);
        }
      };
      return <Stepper slots={slots} row={row} col={0} value={has ? String(cur) : `es. ${maxYear}`} onStep={step} />;
    }
    case 'range': {
      const r = rangeState(f, value);
      const show = (v: number) => (Number.isInteger(v) ? v.toFixed(0) : String(v));
      // Same as the number stepper, on both sides: a step at the edge of the
      // span recomputes the value already there (the full span is "", and no
      // key at all is the same as ""), so it must not be reported as a change.
      const apply = (v: string) => {
        if (v !== (value ?? '')) {
          onApply(v);
        }
      };
      return (
        <View style={styles.rangeCol}>
          <Stepper
            slots={slots}
            row={row}
            col={0}
            label="Da"
            value={show(r.lo)}
            onStep={d => apply(rangeValue(r, Math.min(r.hi, r.lo + d * r.step), r.hi))}
          />
          <Stepper
            slots={slots}
            row={row}
            col={2}
            label="A"
            value={show(r.hi)}
            onStep={d => apply(rangeValue(r, r.lo, Math.max(r.lo, r.hi + d * r.step)))}
          />
        </View>
      );
    }
    default:
      return null;
  }
}

export function FilterPanel({
  filters,
  active,
  width,
  onApply,
  onReset,
  onClose,
}: {
  filters: SearchFilter[];
  active: ActiveFilters;
  width: number;
  onApply: (id: string, value: string) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const closeRef = useRef<View>(null);
  const resetRef = useRef<View>(null);
  useEffect(() => focusSoon(() => closeRef.current), []);
  const any = Object.keys(active).length > 0;
  const sections = filters.map(controlCount);

  const views = useRef(new Map<string, View>());
  const pos = useRef<PanelPos>({row: -1, col: 0});
  const slots = useRef<Slots>({
    ref: (row, col) => v => {
      const k = `${row}:${col}`;
      if (v) {
        views.current.set(k, v);
      } else {
        views.current.delete(k);
      }
    },
    focused: (row, col) => {
      pos.current = {row, col};
    },
  }).current;
  const viewAt = useCallback(
    (p: PanelPos) =>
      p.row < 0
        ? closeRef.current
        : p.row >= sections.length
        ? resetRef.current
        : views.current.get(`${p.row}:${p.col}`),
    [sections.length],
  );

  // Fading out after it closed: keys are the search screen's again, and so is
  // the focus — the traps go too (like PluginNav's !inert), because the
  // refocus closePanel asks for lands inside the fade and cannot leave a trap.
  const leaving = usePresenceLeaving();
  // Registered once: kepler re-subscribes the native listener whenever the
  // handler identity changes (as in PlayerScreen).
  const keyHandler = useRef<Parameters<typeof useTVEventHandler>[0]>(() => {});
  keyHandler.current = evt => {
    const dir = evt.eventType;
    if ((dir !== 'up' && dir !== 'down' && dir !== 'left' && dir !== 'right') || evt.eventKeyAction === 1 || leaving) {
      return;
    }
    const next = panelMove(sections, any, pos.current, dir);
    const v = next && viewAt(next);
    if (next && v) {
      pos.current = next;
      requestFocus(v);
    }
  };
  useTVEventHandler(useCallback(evt => keyHandler.current(evt), []));

  return (
    <FadeIn style={styles.scrim} duration={200} feature="dialogs">
      <FadeIn dx={width * 0.25} duration={260} feature="dialogs" style={styles.panelWrap}>
        <TVFocusGuideView
          style={[styles.panel, {width}]}
          trapFocusLeft={!leaving}
          trapFocusRight={!leaving}
          trapFocusUp={!leaving}
          trapFocusDown={!leaving}>
          <View style={styles.header}>
            <Icon name="tune" size={px(30)} color={colors.primary} />
            <Text style={styles.title}>Filtri</Text>
            <CloseButton ref={closeRef} onPress={onClose} onFocused={() => slots.focused(-1, 0)} />
          </View>
          <View style={styles.divider} />
          <ScrollView style={styles.listScroll} contentContainerStyle={styles.list}>
            {filters.map((f, i) => (
              <View key={f.id} style={[styles.filter, i > 0 && styles.filterSep]}>
                <Text style={styles.filterLabel}>{f.label.toUpperCase()}</Text>
                <FilterBody f={f} value={active[f.id]} onApply={v => onApply(f.id, v)} slots={slots} row={i} />
              </View>
            ))}
          </ScrollView>
          {any ? (
            <View style={styles.footer}>
              <ResetButton
                ref={resetRef}
                onFocused={() => slots.focused(sections.length, 0)}
                onPress={() => {
                  onReset();
                  pos.current = {row: -1, col: 0};
                  focusSoon(() => closeRef.current);
                }}
              />
            </View>
          ) : null}
        </TVFocusGuideView>
      </FadeIn>
    </FadeIn>
  );
}

const CloseButton = forwardRef<View, {onPress: () => void; onFocused: () => void}>(function CloseButton(
  {onPress, onFocused},
  ref,
) {
  const [focused, setFocused] = useState(false);
  const trap = !usePresenceLeaving();
  return (
    <TVFocusGuideView trapFocusUp={trap} trapFocusDown={trap} trapFocusLeft={trap} trapFocusRight={trap}>
      <Pressable
        ref={ref}
        hasTVPreferredFocus
        accessibilityLabel="Chiudi filtri"
        onFocus={() => {
          setFocused(true);
          onFocused();
        }}
        onBlur={() => setFocused(false)}
        onPress={onPress}
        style={styles.close}>
        <FocusTint on={focused} inset={px(2)} style={styles.closeFocused} />
        <Icon name="close" size={px(30)} color={focused ? colors.textHigh : colors.textMid} />
      </Pressable>
    </TVFocusGuideView>
  );
});

const ResetButton = forwardRef<View, {onPress: () => void; onFocused: () => void}>(function ResetButton(
  {onPress, onFocused},
  ref,
) {
  const [focused, setFocused] = useState(false);
  const trap = !usePresenceLeaving();
  return (
    <TVFocusGuideView trapFocusUp={trap} trapFocusDown={trap} trapFocusLeft={trap} trapFocusRight={trap}>
      <Pressable
        ref={ref}
        accessibilityLabel="Rimuovi filtri"
        onFocus={() => {
          setFocused(true);
          onFocused();
        }}
        onBlur={() => setFocused(false)}
        onPress={onPress}
        style={styles.reset}>
        <FocusTint on={focused} inset={px(1)} style={styles.resetFocused} />
        <Text style={[styles.resetText, focused && styles.chipTextOn]}>Rimuovi filtri</Text>
      </Pressable>
    </TVFocusGuideView>
  );
});

const styles = scaledStyles({
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'flex-end',
  },
  panelWrap: {height: '100%'},
  panel: {
    height: '100%',
    backgroundColor: colors.surface,
    borderLeftWidth: 1,
    borderLeftColor: colors.border,
  },
  header: {flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 24, paddingRight: 12, paddingVertical: 20},
  title: {flex: 1, color: colors.textHigh, fontSize: 28, fontWeight: '700'},
  close: {padding: 10, borderRadius: 10, borderWidth: 2, borderColor: 'transparent'},
  closeFocused: {
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.primary,
    backgroundColor: 'rgba(124,106,247,0.16)',
  },
  divider: {height: 1, backgroundColor: colors.border},
  // paddingLeft: room for a focused chip's zoom (the scroll view clipped
  // the first chip of each row on the left).
  listScroll: {marginLeft: -8},
  list: {paddingVertical: 8, paddingRight: 14, paddingLeft: 8},
  filter: {paddingHorizontal: 20, paddingVertical: 14},
  filterSep: {borderTopWidth: 1, borderTopColor: 'rgba(42,42,74,0.5)'},
  filterLabel: {color: colors.textLow, fontSize: 18, fontWeight: '700', letterSpacing: 1.2, marginBottom: 12},
  wrap: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  chip: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: colors.border,
    backgroundColor: colors.surface2,
  },
  chipSelected: {backgroundColor: 'rgba(124,106,247,0.35)', borderColor: 'rgba(124,106,247,0.6)'},
  chipFocused: {borderRadius: 20, borderWidth: 2, borderColor: colors.primary},
  chipText: {color: colors.textMid, fontSize: 20},
  chipTextOn: {color: colors.textHigh},
  stepper: {flexDirection: 'row', alignItems: 'center'},
  stepLabel: {width: 44, color: colors.textLow, fontSize: 18, fontWeight: '600'},
  stepValue: {
    color: colors.textHigh,
    fontSize: 24,
    fontWeight: '700',
    marginHorizontal: 16,
    minWidth: 70,
    textAlign: 'center',
  },
  rangeCol: {gap: 10},
  footer: {padding: 16},
  reset: {
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 1,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  // A layer over the 1-wide edge (Motion's FocusTint): same size focused or not.
  resetFocused: {
    borderRadius: 10,
    borderColor: colors.primary,
    borderWidth: 2,
    backgroundColor: 'rgba(124,106,247,0.16)',
  },
  resetText: {color: colors.textMid, fontSize: 20, fontWeight: '600'},
});
