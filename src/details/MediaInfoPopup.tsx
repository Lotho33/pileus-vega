// "Dettagli" from a card's long-press menu: pileus-player's
// _MediaDetailsPopup (home_screen/popups.dart). The details page's related /
// similar cards open the same popup, with their relation ("Sequel"…) as `tag`. Poster, title, meta chips and
// genres on top, then TRAMA and CAST, and a "Chiudi" bar at the bottom that
// holds focus: ↑/↓ scroll the text, OK and Back close it.
// Sizes are Flutter's, in dp of its 540-tall TV canvas, written here doubled
// as 1080p pixels (scaledStyles / px), so the Samsung web build — whose
// window is 1080 tall, not 540 — draws them at the same size as Vega.

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Animated, Image, Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {FocusTint, PopIn, useFocusScale, usePresenceLeaving} from '../components/Motion';
import {Text} from '../components/Text';
import {TVFocusGuideView, useKeplerBackHandler, useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {Icon, IconName} from '../components/Icon';
import {mycelium} from '../core/api';
import {focusSoon} from '../core/focus';
import {posterSrc} from '../core/images';
import {colors, px, scaledStyles} from '../theme';
import {Info, infoOf} from './format';
import {Spinner} from '../components/Spinner';

const BG = '#0E0E1A';
const LILAC = '#B8A9FF';
const META = '#9E9EA8';
const SCROLL_STEP = 140;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A screen-relative font size (`frac` of a 1080 screen) with a floor in 1080p px. */
export const popupFs = (H: number, frac: number, min: number) => Math.max(px(min), H * (frac / 1080));

// `color` is the icon's only: a rating's star is yellow, its number like the rest.
function MetaChip({icon, label, color = META, fs}: {icon: IconName; label: string; color?: string; fs: number}) {
  return (
    <View style={popupStyles.metaChip}>
      <Icon name={icon} size={fs * 1.08} color={color} />
      <Text style={{color: META, fontSize: fs, fontWeight: '500', marginLeft: fs * 0.31}}>{label}</Text>
    </View>
  );
}

/** The popups' bottom bar: holds focus, OK closes (PlotDialog uses it too). */
export function CloseBar({onClose, hint = true}: {onClose: () => void; hint?: boolean}) {
  const ref = useRef<View>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => focusSoon(() => ref.current), []);
  const color = focused ? colors.textHigh : colors.textMid;
  const zoom = useFocusScale(focused, 1.04);
  return (
    <View style={popupStyles.barRow}>
      <Animated.View collapsable={false} style={{transform: [{scale: zoom}]}}>
        <Pressable
          ref={ref}
          accessibilityLabel="Chiudi"
          hasTVPreferredFocus
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onPress={onClose}
          style={popupStyles.pill}>
          <FocusTint on={focused} inset={px(3)} style={popupStyles.pillOn} />
          <Icon name="close" size={px(20)} color={color} />
          <Text style={[popupStyles.barText, {color}]}>CHIUDI</Text>
        </Pressable>
      </Animated.View>
      {hint ? (
        <View style={popupStyles.key}>
          <Text style={popupStyles.keyText}>↑↓ scorri</Text>
        </View>
      ) : null}
    </View>
  );
}

export /** A half of the bottom bar beside "Chiudi" (OpenBar). */
function BarButton({
  icon,
  label,
  first,
  onPress,
}: {
  icon: IconName;
  label: string;
  first?: boolean;
  onPress: () => void;
}) {
  const ref = useRef<View>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => (first ? focusSoon(() => ref.current) : undefined), [first]);
  const color = focused ? colors.textHigh : colors.textMid;
  const zoom = useFocusScale(focused, 1.04);
  return (
    <Animated.View collapsable={false} style={[popupStyles.half, {transform: [{scale: zoom}]}]}>
      <Pressable
        ref={ref}
        accessibilityLabel={label}
        hasTVPreferredFocus={first}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onPress={onPress}
        style={popupStyles.pill}>
        <FocusTint on={focused} inset={px(3)} style={popupStyles.pillOn} />
        <Icon name={icon} size={px(20)} color={color} />
        <Text style={[popupStyles.barText, {color}]}>{label.toUpperCase()}</Text>
      </Pressable>
    </Animated.View>
  );
}

/**
 * The bottom bar with a way on: "Episodi" / "Vai ai dettagli" (focused, so
 * OK goes there at once) and "Chiudi"; ←/→ between them, ↑/↓ still scroll.
 */
function OpenBar({open, onClose}: {open: {label: string; icon: IconName; onPress: () => void}; onClose: () => void}) {
  return (
    <View style={popupStyles.barRow}>
      <BarButton first icon={open.icon} label={open.label} onPress={open.onPress} />
      <BarButton icon="close" label="Chiudi" onPress={onClose} />
    </View>
  );
}

export function Section({title, children}: {title: string; children: React.ReactNode}) {
  return (
    <View style={popupStyles.section}>
      <Text style={popupStyles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

export function MediaInfoPopup({
  pluginId,
  mediaId,
  title,
  poster,
  rating = 0,
  year = 0,
  plot = '',
  tag = '',
  W,
  H,
  open,
  onClose,
}: {
  pluginId: string;
  mediaId: string;
  title: string;
  poster: string;
  /** The card's own values, shown until GetDetails answers (and kept when it has none). */
  rating?: number;
  year?: number;
  plot?: string;
  /** A related card's relation ("Sequel", "Prequel"…), a chip under the title. */
  tag?: string;
  W: number;
  H: number;
  /** The page beyond the popup: series → its episodes, a film → its details. */
  open?: {label: string; icon: IconName; onPress: () => void};
  onClose: () => void;
}) {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState(false);
  const [headH, setHeadH] = useState(0);
  const scroll = useRef<ScrollView>(null);
  const offset = useRef(0);
  const box = useRef({view: 0, content: 0});

  useEffect(() => {
    let alive = true;
    mycelium
      .getDetails(pluginId, mediaId)
      .then(r => alive && setInfo(infoOf(r)))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [pluginId, mediaId]);

  // Fading out after it closed (Presence): Back is for what's under it. The
  // traps go with it (like PluginNav's !inert): the caller's refocus lands
  // inside the fade, and with the traps still on it cannot leave the popup —
  // it is stranded on the node the unmount at POPUP_OUT_MS takes away.
  const leaving = usePresenceLeaving();
  const leavingRef = useRef(false);
  leavingRef.current = leaving;
  const keplerBack = useKeplerBackHandler();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const sub = keplerBack.addEventListener('hardwareBackPress', () => {
      if (leavingRef.current) {
        return false;
      }
      onCloseRef.current();
      return true;
    });
    return () => sub.remove();
  }, [keplerBack]);

  // Registered once: kepler re-subscribes the native listener whenever the
  // handler identity changes (as in PlayerScreen).
  const keyHandler = useRef<Parameters<typeof useTVEventHandler>[0]>(() => {});
  keyHandler.current = evt => {
    if (evt.eventKeyAction === 1 || (evt.eventType !== 'up' && evt.eventType !== 'down')) {
      return;
    }
    // Clamped: past the end, ↑ would first have to "unwind" the extra steps.
    const max = Math.max(0, box.current.content - box.current.view);
    offset.current = clamp(offset.current + SCROLL_STEP * (evt.eventType === 'up' ? -1 : 1), 0, max);
    scroll.current?.scrollTo({y: offset.current, animated: true});
  };
  useTVEventHandler(useCallback(evt => keyHandler.current(evt), []));

  const k = H / 1080;
  const posterW = clamp(H * (140 / 1080), 100, 360);
  const metaFs = popupFs(H, 13, 20);
  const shownYear = info?.year || year;
  const shownRating = info?.rating || rating;
  const shownPlot = info?.plot || plot;
  const shownPoster = poster || info?.poster || '';

  const meta: {icon: IconName; label: string; color?: string}[] = [];
  if (shownYear > 0) {
    meta.push({icon: 'calendar', label: String(shownYear)});
  }
  if (shownRating > 0) {
    meta.push({icon: 'star', label: shownRating.toFixed(1), color: '#FFD700'});
  }
  if (info?.contentRating) {
    meta.push({icon: 'shield', label: info.contentRating});
  }
  if (info?.runtime) {
    meta.push({icon: 'timer', label: info.runtime});
  }
  if (info?.status) {
    meta.push({icon: 'info', label: info.status});
  }
  if (info?.network) {
    meta.push({icon: 'tv', label: info.network});
  }

  const loading = !info && !error;
  return (
    <PopIn style={popupStyles.scrim}>
      <TVFocusGuideView
        style={[
          popupStyles.card,
          // 62% of the screen with the dialogs' thin outline: edge to edge
          // and borderless it outweighed every other popup of the app.
          {width: W * 0.62, maxHeight: H - 2 * H * (40 / 1080)},
        ]}
        trapFocusLeft={!leaving}
        trapFocusRight={!leaving}
        trapFocusUp={!leaving}
        trapFocusDown={!leaving}>
        {loading ? (
          <View style={popupStyles.loading}>
            <Spinner />
          </View>
        ) : error ? (
          <View style={popupStyles.loading}>
            <Text style={popupStyles.error}>Dettagli non disponibili.</Text>
          </View>
        ) : (
          <ScrollView
            ref={scroll}
            style={popupStyles.flexible}
            scrollEventThrottle={50}
            onLayout={e => (box.current.view = e.nativeEvent.layout.height)}
            onContentSizeChange={(_, h) => (box.current.content = h)}
            onScroll={e => (offset.current = e.nativeEvent.contentOffset.y)}
            showsVerticalScrollIndicator={false}>
            <View
              style={[popupStyles.header, shownPoster ? {minHeight: posterW * 1.5} : null]}
              onLayout={e => setHeadH(e.nativeEvent.layout.height)}>
              {shownPoster ? (
                <View style={[popupStyles.poster, {width: posterW}]}>
                  {headH > 0 ? (
                    <Image
                      source={{uri: posterSrc(shownPoster, Math.round(posterW), true)}}
                      style={{width: posterW, height: headH}}
                      resizeMode="cover"
                    />
                  ) : null}
                </View>
              ) : null}
              <View style={[popupStyles.headInfo, {padding: 24 * k, paddingBottom: 20 * k}]}>
                <Text style={[popupStyles.title, {fontSize: popupFs(H, 22, 28)}]}>{title}</Text>
                {tag ? (
                  <View
                    style={[
                      popupStyles.genre,
                      popupStyles.tag,
                      {paddingHorizontal: 10 * k, paddingVertical: 3 * k, marginTop: 8 * k},
                    ]}>
                    <Text style={[popupStyles.genreText, {fontSize: popupFs(H, 12, 18), fontWeight: '700'}]}>
                      {tag}
                    </Text>
                  </View>
                ) : null}
                {meta.length ? (
                  <View style={[popupStyles.wrap, {marginTop: 10 * k, columnGap: 12 * k, rowGap: 6 * k}]}>
                    {meta.map(m => (
                      <MetaChip key={m.icon} icon={m.icon} label={m.label} color={m.color} fs={metaFs} />
                    ))}
                  </View>
                ) : null}
                {info?.genres.length ? (
                  <View style={[popupStyles.wrap, {marginTop: 10 * k, gap: 6 * k}]}>
                    {info.genres.map(g => (
                      <View key={g} style={[popupStyles.genre, {paddingHorizontal: 10 * k, paddingVertical: 3 * k}]}>
                        <Text style={[popupStyles.genreText, {fontSize: popupFs(H, 12, 18)}]}>{g}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            </View>
            {shownPlot ? (
              <Section title="TRAMA">
                <Text style={[popupStyles.plot, {fontSize: popupFs(H, 15, 22), lineHeight: popupFs(H, 15, 22) * 1.65}]}>
                  {shownPlot}
                </Text>
              </Section>
            ) : null}
            {info?.cast.length ? (
              <Section title="CAST">
                <Text style={[popupStyles.cast, {fontSize: popupFs(H, 14, 20), lineHeight: popupFs(H, 14, 20) * 1.5}]}>
                  {info.cast.slice(0, 10).join(', ')}
                </Text>
              </Section>
            ) : null}
            <View style={{height: 24 * k}} />
          </ScrollView>
        )}
        {/* A bar while GetDetails flies too: without one the card holds no
            focusable control at all, so the traps trap nothing (no hint —
            there is nothing to scroll yet). */}
        {loading ? (
          <CloseBar onClose={onClose} hint={false} />
        ) : open ? (
          <OpenBar open={open} onClose={onClose} />
        ) : (
          <CloseBar onClose={onClose} />
        )}
      </TVFocusGuideView>
    </PopIn>
  );
}

export const popupStyles = scaledStyles({
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.54)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {borderRadius: 36, overflow: 'hidden', backgroundColor: BG, borderWidth: 2, borderColor: '#2A2A4A'},
  loading: {height: 400, alignItems: 'center', justifyContent: 'center'},
  error: {color: '#E57373', fontSize: 24},
  flexible: {flexGrow: 0, flexShrink: 1},
  header: {flexDirection: 'row', alignItems: 'stretch'},
  poster: {backgroundColor: '#1A1A2A'},
  headInfo: {flex: 1, backgroundColor: '#13131E'},
  title: {color: colors.textHigh, fontWeight: '800', lineHeight: undefined},
  wrap: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center'},
  metaChip: {flexDirection: 'row', alignItems: 'center'},
  genre: {
    borderRadius: 40,
    borderWidth: 2,
    borderColor: 'rgba(124,106,247,0.4)',
    backgroundColor: 'rgba(124,106,247,0.18)',
  },
  genreText: {color: LILAC, fontWeight: '500'},
  tag: {alignSelf: 'flex-start'},
  section: {paddingHorizontal: 24, paddingTop: 20, paddingBottom: 4},
  sectionTitle: {color: colors.textLow, fontSize: 18, fontWeight: '700', letterSpacing: 3, marginBottom: 10},
  plot: {color: 'rgba(255,255,255,0.8)'},
  cast: {color: 'rgba(255,255,255,0.7)'},
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 36,
    borderTopWidth: 2,
    borderTopColor: 'rgba(242,242,240,0.08)',
  },
  barOn: {backgroundColor: 'rgba(124,106,247,0.15)'},
  // The bottom bar's buttons as pills (the app's other buttons and menus),
  // not flat halves of a strip.
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 24,
    paddingHorizontal: 40,
    paddingVertical: 24,
    borderTopWidth: 2,
    borderTopColor: 'rgba(242,242,240,0.08)',
  },
  half: {flex: 1},
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 22,
    paddingHorizontal: 48,
    borderRadius: 999,
    borderWidth: 3,
    borderColor: 'rgba(242,242,240,0.16)',
    backgroundColor: 'rgba(242,242,240,0.05)',
  },
  pillOn: {borderRadius: 999, borderWidth: 3, borderColor: colors.primary, backgroundColor: 'rgba(124,106,247,0.28)'},
  barDivider: {width: 2, backgroundColor: 'rgba(242,242,240,0.08)'},
  barText: {fontSize: 18, fontWeight: '700', letterSpacing: 3, marginLeft: 20},
  key: {
    marginLeft: 48,
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: 'rgba(242,242,240,0.18)',
  },
  keyText: {color: colors.textLow, fontSize: 15, fontWeight: '600'},
});
