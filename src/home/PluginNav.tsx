// Side panel listing the plugins (pileus-player widgets/plugin_nav.dart):
// opened with ← from a row's first card, closed with →/Back or by picking.
// Focus is trapped inside while it's open: ← at its edge does nothing.

import React, {forwardRef, memo, useEffect, useMemo, useRef, useState} from 'react';
import {Animated, findNodeHandle, Pressable, ScrollView, View} from 'react-native';
import {FOCUS_MS, useFocusScale} from '../components/Motion';
import {SLIDE, SlideIn} from '../components/SlideIn';
import {motionOn} from '../core/motion';
import {Text} from '../components/Text';
import {TVFocusGuideView} from '@amazon-devices/react-native-kepler';
import AsyncStorage from '@amazon-devices/react-native-async-storage__async-storage';
import {SvgXml} from '@amazon-devices/react-native-svg';
import {ICON_ASPECT, ICON_SVG, WORDMARK_ASPECT, WORDMARK_SVG} from '../assets/branding';
import {Gradient} from '../components/Gradient';
import {Icon, IconName} from '../components/Icon';
import {mycelium} from '../core/api';
import {focusSoon, requestFocus} from '../core/focus';
import type {PluginInfo} from '../gen/media';
import {monochromeSvg, padSvg} from '../core/svgMono';
import {colors, scaledStyles} from '../theme';
import {KIND_MS, KindPill} from './KindPill';
import type {HomeLayout} from './layout';
import {NAV_KINDS, NavKind, navKindOf, navKindsIn} from './navKinds';

// The last plugin opened of each kind, for this session: where ↓ from the pill
// lands when the one on screen is of another kind.
const lastOfKind = new Map<NavKind, string>();

// /plugin-icon/{id} bodies, already monochrome; '' = server has none. Kept
// on disk too: fetched on every launch, the icons popped in a moment after
// the nav. The disk copy is read as soon as this module loads (the app's
// start), shown first, and checked against the server once per session.
const ICON_KEY = 'pileus.pluginIcons.v1';
const iconCache = new Map<string, string>();
const diskReady: Promise<void> = AsyncStorage.getItem(ICON_KEY)
  .then(raw => {
    const saved = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    for (const [id, xml] of Object.entries(saved)) {
      if (!iconCache.has(id) && typeof xml === 'string') {
        iconCache.set(id, xml);
      }
    }
  })
  .catch(() => {});
// One revalidation per plugin per session, shared by every caller (the
// prefetch from the home and each PluginIcon), like plugin_nav.dart's
// _pluginSvgFetches.
const fetches = new Map<string, Promise<string | null>>();

function saveIcons() {
  AsyncStorage.setItem(ICON_KEY, JSON.stringify(Object.fromEntries(iconCache))).catch(() => {});
}

const ICON_TIMEOUT_MS = 4000;

/** The server's icon: its body, '' when it has none, null when unreachable. */
async function fetchIcon(pluginId: string): Promise<string | null> {
  try {
    const r = await Promise.race([
      fetch(`${mycelium.origin}/plugin-icon/${encodeURIComponent(pluginId)}`),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ICON_TIMEOUT_MS)),
    ]);
    if (r.status === 404) {
      return '';
    }
    if (!r.ok) {
      return null;
    }
    const type = r.headers.get('content-type') ?? '';
    const body = await r.text();
    return type.includes('svg') || body.includes('<svg') ? monochromeSvg(body) : '';
  } catch {
    return null;
  }
}

/** Memory/disk copy refreshed from the server once per session. */
function revalidate(pluginId: string): Promise<string | null> {
  let p = fetches.get(pluginId);
  if (!p) {
    p = fetchIcon(pluginId).then(fresh => {
      if (fresh === null) {
        // Unreachable: keep what we have, a later call tries again.
        fetches.delete(pluginId);
        return null;
      }
      if (iconCache.get(pluginId) !== fresh) {
        iconCache.set(pluginId, fresh);
        saveIcons();
      }
      return fresh;
    });
    fetches.set(pluginId, p);
  }
  return p;
}

/**
 * Called by the home as soon as it has the plugin list: the side panel is
 * mounted only when it opens, so without this the very first opening (a
 * fresh install, a new plugin, a server change) drew the placeholders while
 * the icons downloaded. pileus-player resolves them when the home builds.
 */
export function prefetchPluginIcons(pluginIds: string[]) {
  diskReady.then(() => pluginIds.forEach(id => revalidate(id)));
}

/** The air around a logo, as a share of its side. */
const ICON_PAD = 0.08;

const PluginIcon = memo(function PluginIcon({pluginId, size, color}: {pluginId: string; size: number; color: string}) {
  const [xml, setXml] = useState(iconCache.get(pluginId));
  useEffect(() => {
    let alive = true;
    (async () => {
      if (!iconCache.has(pluginId)) {
        await diskReady;
        if (alive && iconCache.has(pluginId)) {
          setXml(iconCache.get(pluginId));
        }
      }
      const fresh = await revalidate(pluginId);
      if (alive && fresh !== null) {
        setXml(fresh);
      }
    })();
    return () => {
      alive = false;
    };
  }, [pluginId]);

  // Drawn as big as `size`, in a box larger by the air around it and of whole
  // pixels; the box takes no more room in the row than the drawing.
  const box = Math.ceil(size * (1 + 2 * ICON_PAD));
  const padded = useMemo(() => (xml ? padSvg(xml, ICON_PAD) : ''), [xml]);
  if (padded) {
    return (
      <View style={{margin: (size - box) / 2}}>
        <SvgXml xml={padded} width={box} height={box} color={color} />
      </View>
    );
  }
  // While loading, or when the plugin ships none: a generic glyph, as
  // plugin_nav.dart's Icons.extension_rounded.
  return <Icon name="extension" size={size} color={color} />;
});

interface NavItemProps {
  label: string;
  pluginId?: string;
  icon?: IconName;
  selected: boolean;
  preferred: boolean;
  L: HomeLayout;
  onPress: () => void;
  /** Once it has focus (the list scrolls its row into view). */
  onFocusRow?: () => void;
  closing?: boolean;
}

// _PluginNavItem / _NavAction in plugin_nav.dart: a violet tint and outline,
// never a solid fill — the selected plugin keeps the stronger one whether
// focused or not, a focused row the lighter one. Sizes in 1080p pixels
// (`u`), as the Flutter code's sh * (n / 1080); radius 14 and border 2 are
// plain units on its 540-tall canvas, doubled here.
// In like a drawer; out quicker, so ←/→ back to the row is never waited on.
export const NAV_IN_MS = 200;
export const NAV_OUT_MS = 180;

/** How far the list of another kind comes from (1080p pixels). */
const ENTER_X = 48;

/** The strip at an end of the list that has more past it (1080p pixels). */
const MORE_H = 52;

/** "It goes on": the edge row fading out under a small arrow. Nothing to focus. */
function MoreEdge({up = false, u}: {up?: boolean; u: number}) {
  return (
    <View
      pointerEvents="none"
      testID={up ? 'nav-more-up' : 'nav-more-down'}
      style={[styles.more, up ? styles.moreUp : styles.moreDown, {height: MORE_H * u}]}>
      <Gradient name={up ? 'navMoreUp' : 'navMoreDown'} direction="toBottom" />
      <Icon name={up ? 'chevronUp' : 'chevronDown'} size={34 * u} color={colors.textMid} />
    </View>
  );
}

const NavItem = forwardRef<View, NavItemProps>(function NavItem(
  {label, pluginId, icon, selected, preferred, L, onPress, onFocusRow, closing},
  ref,
) {
  const [focused, setFocused] = useState(false);
  const u = L.H / 1080;
  const isAction = !pluginId;
  const active = selected || focused;
  const dim = isAction ? 'rgba(242,242,240,0.55)' : 'rgba(242,242,240,0.45)';
  const iconColor = active ? colors.textHigh : dim;
  const textColor = active ? colors.textHigh : isAction ? dim : 'rgba(242,242,240,0.6)';
  // Moving through the list: the focus tint fades between rows and the
  // row grows a little, instead of the highlight jumping.
  const zoom = useFocusScale(focused, 1.04, 'navItems');
  const tint = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const to = focused && !selected ? 1 : 0;
    if (!motionOn('navItems')) {
      tint.setValue(to);
      return;
    }
    const a = Animated.timing(tint, {toValue: to, duration: FOCUS_MS + 40, useNativeDriver: true});
    a.start();
    return () => a.stop();
  }, [focused, selected, tint]);
  return (
    <Animated.View collapsable={false} style={{transform: [{scale: zoom}]}}>
      <Pressable
        ref={ref}
        hasTVPreferredFocus={preferred}
        focusable={!closing}
        accessibilityLabel={label}
        onFocus={() => {
          setFocused(true);
          onFocusRow?.();
        }}
        onBlur={() => setFocused(false)}
        onPress={onPress}
        style={[
          styles.item,
          {
            marginHorizontal: 16 * u,
            marginVertical: 4 * u,
            paddingHorizontal: 24 * u,
            paddingVertical: 20 * u,
            gap: (isAction ? 20 : 16) * u,
          },
          selected ? styles.itemSelected : null,
        ]}>
        <Animated.View collapsable={false} pointerEvents="none" style={[styles.tint, {opacity: tint}]} />
        {pluginId ? <PluginIcon pluginId={pluginId} size={42.5 * u} color={iconColor} /> : null}
        {icon ? <Icon name={icon} size={42.5 * u} color={iconColor} /> : null}
        <Text
          style={[
            styles.itemText,
            {
              color: textColor,
              fontSize: L.H * (isAction ? 0.0238 : 0.0265),
              fontWeight: isAction ? 'normal' : selected ? '700' : '500',
            },
          ]}
          numberOfLines={1}>
          {label}
        </Text>
      </Pressable>
    </Animated.View>
  );
});

// Memoised: the shell re-renders on every toast, popup and state change, and
// a fresh `actions`/`onSelect` there rebuilt every row of a panel that is
// mounted (and drawn off-screen) whatever is open over the home.
export const PluginNav = memo(function PluginNav({
  plugins,
  selected,
  L,
  focusAction,
  onSelect,
  actions,
  closing = false,
  covered = false,
  instant = false,
  onPill,
}: {
  /** The Video/Musica/Podcast pill has the focus: ←/→ are its own. */
  onPill?: React.MutableRefObject<boolean>;
  /** Under the settings page: drawn (so it's there as the page fades
   * away) but not focusable, and it doesn't take the focus. */
  covered?: boolean;
  /** Already open (back from a page it opened): no slide in. */
  instant?: boolean;
  /** On its way out (HomeScreen keeps it a moment): slides away, unfocusable. */
  closing?: boolean;
  plugins: PluginInfo[];
  selected: number;
  L: HomeLayout;
  /** Land on this action instead of the selected plugin (back from it). */
  focusAction?: string;
  onSelect: (index: number) => void;
  actions: {label: string; icon: IconName; onPress: () => void}[];
}) {
  const logoH = L.H * 0.075;
  const actionRef = useRef<View>(null);
  const inert = closing || covered;
  const open = plugins[selected];
  const kinds = navKindsIn(plugins);
  // The pill has been used since the menu opened: from then on the open
  // plugin's row must not ask for the focus, or it takes it back.
  const pilled = useRef(false);
  const [picked, setPicked] = useState<NavKind>(() => navKindOf(open));
  // Every opening starts from the kind of the plugin on screen.
  const [wasInert, setWasInert] = useState(inert);
  if (wasInert !== inert) {
    setWasInert(inert);
    if (!inert) {
      pilled.current = false;
      setPicked(navKindOf(open));
    }
  }
  const kind = kinds.includes(picked) ? picked : navKindOf(open);
  const rows = kinds.length > 1 ? plugins.filter(p => navKindOf(p) === kind) : plugins;
  // Where the list is entered from the pill: the open plugin, the last one
  // used of this kind, the first.
  const entry = Math.max(
    0,
    rows.includes(open) ? rows.indexOf(open) : rows.findIndex(p => p.pluginId === lastOfKind.get(kind)),
  );
  useEffect(() => {
    if (open) {
      lastOfKind.set(navKindOf(open), open.pluginId);
    }
  }, [open]);
  const entryRef = useRef<View>(null);
  const [below, setBelow] = useState<number | undefined>(undefined);
  // The row with the focus: ↑/↓ leave the list only from its ends (scrolled,
  // the pill and the actions are nearer than the row out of sight).
  const [row, setRow] = useState(0);
  // The panel is as tall as the screen and the rows keep their own height, so
  // with more plugins than fit the last ones drew past its bottom edge —
  // focusable, invisible, and nothing to bring them back. The list scrolls
  // and keeps the row it holds in view. Every row is the same height, so the
  // content over the count is the stride (MediaInfoPopup measures its box
  // the same way).
  const list = useRef<ScrollView>(null);
  const box = useRef({view: 0, stride: 0});
  const reveal = useRef(false);
  const offset = useRef(0);
  // Where an animated scroll is going: until it gets there the edges are the
  // target's, or they would flash on the way.
  const target = useRef<number | null>(null);
  const [more, setMore] = useState({up: false, down: false});
  const showEdges = (y: number) => {
    const {view, stride} = box.current;
    const up = view > 0 && y > 1;
    const down = view > 0 && rows.length * stride - view - y > 1;
    setMore(m => (m.up === up && m.down === down ? m : {up, down}));
  };
  const showRow = (index: number, animated: boolean) => {
    const {view, stride} = box.current;
    const max = view > 0 ? Math.max(0, rows.length * stride - view) : 0;
    // The least scroll that leaves the whole row inside the viewport, clear
    // of the strips at its ends (at the first and last row there is none).
    const edge = Math.max(0, Math.min((MORE_H * L.H) / 1080, (view - stride) / 2));
    let y = offset.current;
    if (index * stride - edge < y) {
      y = index * stride - edge;
    } else if ((index + 1) * stride + edge > y + view) {
      y = (index + 1) * stride + edge - view;
    }
    y = Math.min(Math.max(y, 0), max);
    showEdges(y);
    if (Math.abs(y - offset.current) < 0.5) {
      return;
    }
    target.current = animated ? y : null;
    offset.current = y;
    list.current?.scrollTo({y, animated});
  };
  // Mounted once and kept (off-screen and unfocusable while closed): opening
  // is then only a slide. Built at the moment of opening — the logo SVGs,
  // the plugin icons — the panel dropped frames all through its slide.
  const toAction = !!focusAction && actions.some(a => a.label === focusAction);
  // On mount, and again when the settings page on top goes away (the
  // panel stays mounted under it, so it's simply there when it slides off).
  useEffect(() => {
    if (!inert) {
      showRow(entry, false);
      return focusSoon(() => (toAction ? actionRef.current : entryRef.current));
    }
    // On opening (and uncovering) only, not when the target changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inert]);
  // Another kind: its list from the row the pill leads to.
  const entryId = rows[entry]?.pluginId;
  useEffect(() => {
    offset.current = 0;
    target.current = null;
    list.current?.scrollTo({y: 0, animated: false});
    showRow(entry, false);
    reveal.current = true;
    setRow(entry);
    if (kinds.length > 1) {
      setBelow(findNodeHandle(entryRef.current) ?? undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, entryId, kinds.length > 1]);
  // Another kind chosen on the pill: its list comes in from that side. The
  // keys never wait: a new press starts it over with the new list.
  const enter = useRef(new Animated.Value(1)).current;
  const [entering, setEntering] = useState({n: 0, from: 0});
  const onKind = (k: NavKind) => {
    if (motionOn('navKinds')) {
      const order = NAV_KINDS.map(x => x.kind);
      // Before the new rows are drawn, so they never show in place first.
      enter.setValue(0);
      setEntering(e => ({n: e.n + 1, from: order.indexOf(k) > order.indexOf(kind) ? 1 : -1}));
    }
    setPicked(k);
  };
  useEffect(() => {
    if (!entering.n) {
      return;
    }
    const a = Animated.timing(enter, {toValue: 1, duration: KIND_MS, easing: SLIDE, useNativeDriver: true});
    a.start();
    return () => a.stop();
  }, [entering, enter]);
  const enterStyle = useMemo(
    () => ({
      opacity: enter,
      transform: [
        {
          translateX: enter.interpolate({
            inputRange: [0, 1],
            outputRange: [(entering.from * ENTER_X * L.H) / 1080, 0],
          }),
        },
      ],
    }),
    [enter, entering.from, L.H],
  );
  // A plugin gone with the menu open can take away the pill, or the row, that
  // had the focus: it goes to the list rather than nowhere.
  const held = useRef<'pill' | 'row' | null>(null);
  const ids = rows.map(p => p.pluginId).join();
  const pill = kinds.length > 1;
  const was = useRef({ids, pill, kind});
  useEffect(() => {
    const before = was.current;
    was.current = {ids, pill, kind};
    const lostPill = held.current === 'pill' && before.pill && !pill;
    const lostRow = held.current === 'row' && before.kind !== kind;
    if (!inert && (lostPill || lostRow)) {
      return focusSoon(() => entryRef.current);
    }
  }, [ids, pill, kind, inert]);
  const rowList = (
    <ScrollView
      ref={list}
      style={styles.list}
      focusable={false}
      showsVerticalScrollIndicator={false}
      scrollEventThrottle={64}
      onLayout={e => {
        box.current.view = e.nativeEvent.layout.height;
        // «In riproduzione» came or went under it: the same row stays in view.
        showRow(row, false);
      }}
      onContentSizeChange={(_, h) => {
        box.current.stride = rows.length ? h / rows.length : 0;
        // The rows of the kind just chosen are only now laid out.
        if (reveal.current) {
          reveal.current = false;
          showRow(entry, false);
        } else {
          showRow(row, false);
        }
      }}
      onScroll={e => {
        const y = e.nativeEvent.contentOffset.y;
        if (target.current !== null && Math.abs(target.current - y) > 1) {
          return;
        }
        target.current = null;
        offset.current = y;
        showEdges(y);
      }}>
      {rows.map((p, i) => (
        <NavItem
          key={p.pluginId}
          label={p.name || p.pluginId}
          pluginId={p.pluginId}
          ref={i === entry ? entryRef : undefined}
          selected={p === open}
          preferred={p === open && !toAction && !inert && !pilled.current}
          closing={inert}
          L={L}
          onPress={() => onSelect(plugins.indexOf(p))}
          onFocusRow={() => {
            held.current = 'row';
            setRow(i);
            showRow(i, true);
          }}
        />
      ))}
    </ScrollView>
  );
  const listArea = (
    <View style={styles.list}>
      <Animated.View collapsable={false} style={[styles.list, enterStyle]}>
        {rowList}
      </Animated.View>
      {more.up ? <MoreEdge up u={L.H / 1080} /> : null}
      {more.down ? <MoreEdge u={L.H / 1080} /> : null}
    </View>
  );
  // Slides in from the left edge (plugin_nav.dart's AnimatedSlide) and
  // back out when closing.
  // Translate only, from fully off-screen: no opacity (a faded panel is
  // composed off-screen on Vega, and it flickered).
  return (
    <SlideIn
      leaving={closing}
      feature="navSlide"
      inMs={instant ? 0 : NAV_IN_MS}
      outMs={NAV_OUT_MS}
      width={L.navW}
      style={[styles.root, {width: L.navW}]}>
      <TVFocusGuideView
        style={styles.fill}
        trapFocusLeft={!inert}
        trapFocusRight={!inert}
        trapFocusUp={!inert}
        trapFocusDown={!inert}>
        <Gradient name="navPanel" direction="toRight" />
        <View style={[styles.brand, {marginTop: L.H * (48 / 1080), marginBottom: L.H * (16 / 1080)}]}>
          <SvgXml xml={ICON_SVG} height={logoH} width={logoH * ICON_ASPECT} color={colors.textHigh} />
          <SvgXml
            xml={WORDMARK_SVG}
            height={logoH}
            width={logoH * WORDMARK_ASPECT}
            color={colors.textHigh}
            style={{marginLeft: L.H * (10 / 1080)}}
          />
        </View>
        {kinds.length > 1 ? (
          <KindPill
            kinds={kinds}
            kind={kind}
            L={L}
            inert={inert}
            below={below}
            onKind={onKind}
            onEnter={() => requestFocus(entryRef.current)}
            onFocusChange={on => {
              pilled.current = pilled.current || on;
              held.current = on ? 'pill' : null;
              if (onPill) {
                onPill.current = on;
              }
            }}
          />
        ) : null}
        {kinds.length > 1 ? (
          <TVFocusGuideView
            style={styles.list}
            trapFocusUp={!inert && row > 0}
            trapFocusDown={!inert && row < rows.length - 1}>
            {listArea}
          </TVFocusGuideView>
        ) : (
          listArea
        )}
        <View style={styles.divider} />
        <View style={{paddingBottom: L.H * (24 / 1080)}}>
          {actions.map(a => (
            <NavItem
              ref={a.label === focusAction ? actionRef : undefined}
              key={a.label}
              label={a.label}
              icon={a.icon}
              selected={false}
              preferred={a.label === focusAction && toAction && !inert}
              closing={inert}
              L={L}
              onPress={a.onPress}
              onFocusRow={() => (held.current = null)}
            />
          ))}
        </View>
      </TVFocusGuideView>
    </SlideIn>
  );
});

const styles = scaledStyles({
  root: {position: 'absolute', left: 0, top: 0, bottom: 0},
  brand: {flexDirection: 'row', justifyContent: 'center', alignItems: 'center'},
  list: {flex: 1},
  fill: {flex: 1},
  item: {flexDirection: 'row', alignItems: 'center', borderRadius: 28, borderWidth: 4, borderColor: 'transparent'},
  itemSelected: {backgroundColor: 'rgba(124,106,247,0.2)', borderColor: 'rgba(124,106,247,0.7)'},
  // The focused row's look, on a layer of its own that fades in and out
  // (inset by the row's border, drawn over the transparent one).
  tint: {
    position: 'absolute',
    left: -4,
    right: -4,
    top: -4,
    bottom: -4,
    borderRadius: 28,
    borderWidth: 4,
    backgroundColor: 'rgba(124,106,247,0.12)',
    borderColor: 'rgba(124,106,247,0.4)',
  },
  itemText: {flexShrink: 1},
  more: {position: 'absolute', left: 0, right: 0, alignItems: 'center'},
  moreUp: {top: 0, justifyContent: 'flex-start'},
  moreDown: {bottom: 0, justifyContent: 'flex-end'},
  divider: {height: 1, backgroundColor: colors.border},
});
