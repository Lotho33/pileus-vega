// Full-bleed fanart + metadata column of the focused card. Port of the hero
// half of _StandardHomeShell (shell.dart) and HomeHeroBackground.

import React, {memo, useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {Animated, Easing, Image, StyleSheet, View} from 'react-native';
import {motionOn} from '../core/motion';
import {Text} from '../components/Text';
import {Icon} from '../components/Icon';
import {Gradient} from '../components/Gradient';
import {lowPowerUi, useLowPower} from '../core/lowPower';
import {backdropSrc, posterSrc} from '../core/images';
import {haloOffsets, logoDisplaySize, logoHaloFor, logoUrlOnly} from '../core/logo';
import * as perf from '../core/perf';
import {colors, scaledStyles} from '../theme';
import type {HomeLayout} from './layout';
import type {HeroItem} from './model';

// TMDB logos are linked at /original (often 2000+ px PNGs): ask for a
// rendition about as wide as the logo box, as meta_zone.dart's posterSrc.
const logoSrc = (logo: string, L: HomeLayout) => posterSrc(logoUrlOnly(logo), L.metaW * 0.65);

/** URLs the hero will display for `item`, so callers can prefetch them. */
export function heroImageUrls(item: HeroItem, L: HomeLayout): string[] {
  const out: string[] = [];
  if (item.background) {
    out.push(backdropSrc(item.background, L.W, true));
  }
  if (item.logo) {
    out.push(logoSrc(item.logo, L));
  }
  return out;
}

/**
 * The title logo: invisible until decoded, then shown at once (no fade, as
 * meta_zone.dart's _LogoWidget); the title text if it fails (e.g. an SVG,
 * which Image can't decode). A logo that would vanish on the dark hero gets
 * the halo its logo_meta asks for (smart_logo.dart): tinted copies shifted
 * by 1–2 units under it, never a blur.
 */
function HeroLogo({item, L}: {item: HeroItem; L: HomeLayout}) {
  const [state, setState] = useState<'loading' | 'ok' | 'failed'>('loading');
  const t0 = useRef(Date.now());
  // Hardware modesto: no halo (four more copies of the picture).
  const light = useLowPower();
  if (state === 'failed') {
    return <HeroTitle item={item} L={L} />;
  }
  const size = logoDisplaySize(item.logo, item.logoMeta, L.metaW * 0.65, L.zTitleH);
  const uri = logoSrc(item.logo, L);
  const halo = logoHaloFor(item.logo, item.logoMeta);
  const tint = halo.kind === 'light' ? colors.textHigh : '#000';
  return (
    <View style={[{width: size.w, height: size.h}, state !== 'ok' && styles.hidden]}>
      {state === 'ok' && !light
        ? haloOffsets(halo).map(o => (
            <Image
              key={`${o.x},${o.y}`}
              source={{uri}}
              style={[
                StyleSheet.absoluteFill,
                halo.strong ? styles.haloStrong : styles.haloSoft,
                {tintColor: tint, transform: [{translateX: o.x}, {translateY: o.y}]},
              ]}
              resizeMode="contain"
            />
          ))
        : null}
      <Image
        source={{uri}}
        style={StyleSheet.absoluteFill}
        resizeMode="contain"
        onLoad={() => {
          perf.sample('hero logo', Date.now() - t0.current);
          setState('ok');
        }}
        onError={() => setState('failed')}
      />
    </View>
  );
}

// Skia (pileus-player's renderer) has no w900 DM Sans to draw the w900 title
// with, so it thickens the Bold synthetically: every edge pushed out by about
// a sixtieth of the font size, which reads as a heavier, slightly larger
// title. Vega draws the Bold as is; four copies a sixtieth off on the
// diagonals rebuild that weight (one title on screen: cheap).
const EMBOLDEN = 1 / 60;

function HeroTitle({item, L}: {item: HeroItem; L: HomeLayout}) {
  const fs = L.titleFs;
  const o = fs * EMBOLDEN;
  const style = [styles.title, {fontSize: fs, lineHeight: fs * 1.1}];
  // Hardware modesto: the Bold as it is, one text instead of five.
  if (useLowPower()) {
    return (
      <Text style={style} numberOfLines={2}>
        {item.title}
      </Text>
    );
  }
  return (
    <View>
      {[
        [-o, -o],
        [o, -o],
        [-o, o],
        [o, o],
      ].map(([x, y]) => (
        <Text
          key={`${x},${y}`}
          style={[style, styles.emboldenCopy, {transform: [{translateX: x}, {translateY: y}]}]}
          numberOfLines={2}>
          {item.title}
        </Text>
      ))}
      <Text style={style} numberOfLines={2}>
        {item.title}
      </Text>
    </View>
  );
}

interface Layer {
  url: string;
  opacity: Animated.Value;
  loaded: boolean;
  t0: number;
}

/**
 * Fanart stack: a new image is added on top at opacity 0 and fades in only
 * once it has loaded; the ones below are dropped after. Layers keep their
 * key and position, so nothing already on screen remounts (which is what
 * made the old prev/cur pair blink on every change).
 *
 * At most one image waits to load: a newer one replaces it (and unmounting
 * it drops its download), so moving on quickly never leaves a queue of
 * fanart the last card has to wait behind.
 */
const HeroBackground = memo(function HeroBackground({url, W, H}: {url: string; W: number; H: number}) {
  const [layers, setLayers] = useState<Layer[]>([]);

  useEffect(() => {
    setLayers(ls => {
      if (!url) {
        return [];
      }
      if (ls.length && ls[ls.length - 1].url === url) {
        return ls;
      }
      // A fanart still in the stack and loaded (onLoad won't fire again)
      // comes back on its own instead of as a new layer.
      const kept = ls.find(l => l.url === url && l.loaded);
      if (kept) {
        return [kept];
      }
      const shown = ls.filter(l => l.loaded).slice(-1);
      return [...shown, {url, opacity: new Animated.Value(0), loaded: false, t0: Date.now()}];
    });
  }, [url]);

  const onLoad = (layer: Layer) => {
    if (!layer.loaded) {
      layer.loaded = true;
      perf.sample('hero bg', Date.now() - layer.t0);
    }
    // Hardware modesto: the new picture at once, no 260 ms of frames.
    if (lowPowerUi()) {
      layer.opacity.setValue(1);
      setLayers(ls => {
        const i = ls.indexOf(layer);
        return i > 0 ? ls.slice(i) : ls;
      });
      return;
    }
    Animated.timing(layer.opacity, {toValue: 1, duration: 200, useNativeDriver: true}).start(({finished}) => {
      if (finished) {
        setLayers(ls => {
          const i = ls.indexOf(layer);
          return i > 0 ? ls.slice(i) : ls;
        });
      }
    });
  };

  return (
    <View style={StyleSheet.absoluteFill}>
      {layers.map(layer => (
        // The cross-fade on a view around the image (see Cards' CardImage:
        // an animated opacity on the image itself isn't supported on Vega).
        <Animated.View
          collapsable={false}
          key={layer.url}
          style={[StyleSheet.absoluteFill, {width: W, height: H, opacity: layer.opacity}]}>
          <Image
            source={{uri: backdropSrc(layer.url, W, true)}}
            // Explicit size: with absoluteFill alone Vega drew a backdrop smaller
            // than the screen at its own size, a framed picture top right.
            style={{width: W, height: H}}
            resizeMode="cover"
            onLoad={() => onLoad(layer)}
            onError={() => setLayers(ls => ls.filter(l => l !== layer))}
          />
        </Animated.View>
      ))}
    </View>
  );
});

/**
 * Same three layers as shell.dart / HomeHeroBackground. They never change
 * with the item, so they stay out of the hero's re-render on every focus.
 */
const HeroScrims = memo(function HeroScrims({W}: {W: number}) {
  return (
    <>
      <Gradient name="heroFade" direction="toBottom" />
      {/* Hardware modesto: one full-screen layer less to composite. */}
      {useLowPower() ? null : <Gradient name="heroVignette" direction="toRight" />}
      <Gradient name="heroMeta" direction="toRight" style={{width: W * 0.55}} />
    </>
  );
});

function MetaChips({item, L}: {item: HeroItem; L: HomeLayout}) {
  // meta_zone.dart _MetaChip / _Dot: year and rating at w500 in the mid text
  // color, a gold star_rounded icon, a small rounded dot between them.
  const fs = L.metaFs;
  const parts: React.ReactNode[] = [];
  if (item.year > 0) {
    parts.push(
      <Text key="y" style={[styles.chip, {fontSize: fs}]}>
        {item.year}
      </Text>,
    );
  }
  if (item.rating > 0) {
    if (parts.length) {
      const dot = Math.min(8, Math.max(2, (L.H * 3) / 1080));
      parts.push(<View key="d" style={[styles.dot, {width: dot, height: dot, marginHorizontal: (L.H * 10) / 1080}]} />);
    }
    parts.push(
      <View key="r" style={styles.metaRow}>
        <Icon name="star" size={fs * 0.9} color="#FFD700" />
        <Text style={[styles.chip, {fontSize: fs, marginLeft: fs * 0.17}]}>{item.rating.toFixed(1)}</Text>
      </View>,
    );
  }
  return <View style={styles.metaRow}>{parts}</View>;
}

// A new title's text dissolves in lightly (from half strength, opacity only:
// sliding it up made the whole block shake while scrolling fast).
const META_IN_MS = 160;

function useMetaIn(key: string, fade: boolean): {opacity: Animated.AnimatedInterpolation<number>} {
  const v = useRef(new Animated.Value(1)).current;
  const last = useRef(key);
  if (last.current !== key) {
    last.current = key;
    // Set in the same render that draws the new text, so it never shows a
    // frame at full strength before the fade starts.
    v.stopAnimation();
    v.setValue(fade && motionOn('heroMeta') ? 0 : 1);
  }
  useEffect(() => {
    if (!fade || !motionOn('heroMeta')) {
      v.setValue(1);
      return;
    }
    const a = Animated.timing(v, {
      toValue: 1,
      duration: META_IN_MS,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    });
    a.start();
    return () => a.stop();
  }, [key, v, fade]);
  return {opacity: v.interpolate({inputRange: [0, 1], outputRange: [0.5, 1]})};
}

export const Hero = memo(function Hero({item, L}: {item: HeroItem | null; L: HomeLayout}) {
  const left = L.hPad;
  const metaIn = useMetaIn(item?.key ?? '', !!item?.metaFade);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <HeroBackground url={item?.background ?? ''} W={L.W} H={L.H} />
      <HeroScrims W={L.W} />
      {item ? (
        // Only as big as the text (not the screen): what fades is composed
        // off-screen, and the smaller the cheaper.
        <Animated.View
          collapsable={false}
          style={[
            styles.abs,
            {left: 0, top: 0, width: left + L.metaW, height: L.tPlot + L.plotFs * 1.5 * L.plotLines + 8},
            metaIn,
          ]}>
          <View style={[styles.abs, {left, top: L.metaTop, width: L.metaW, height: L.zTitleH}]}>
            {item.logo ? <HeroLogo key={item.logo} item={item} L={L} /> : <HeroTitle item={item} L={L} />}
          </View>
          <View style={[styles.abs, {left, top: L.tMeta, width: L.metaW, height: L.zMetaH}]}>
            <MetaChips item={item} L={L} />
          </View>
          <View style={[styles.abs, styles.genres, {left, top: L.tGenres, width: L.metaW}]}>
            {item.genres.map(g => (
              <View
                key={g}
                style={[styles.genre, {paddingHorizontal: L.H * (9 / 1080), paddingVertical: L.H * (3 / 1080)}]}>
                <Text style={[styles.genreText, {fontSize: L.genreFs}]}>{g}</Text>
              </View>
            ))}
          </View>
          {item.plot ? (
            <Text
              style={[
                styles.abs,
                styles.plot,
                {
                  left,
                  top: L.tPlot,
                  width: L.metaW * 0.8,
                  fontSize: L.plotFs,
                  lineHeight: L.plotFs * 1.5,
                },
              ]}
              numberOfLines={L.plotLines}>
              {item.plot}
            </Text>
          ) : null}
        </Animated.View>
      ) : null}
    </View>
  );
});

const styles = scaledStyles({
  abs: {position: 'absolute', justifyContent: 'center'},
  hidden: {opacity: 0},
  haloStrong: {opacity: 0.9},
  haloSoft: {opacity: 0.6},
  // shell.dart: w900, height 1.10, letterSpacing -0.5 on the 540-unit TV
  // canvas (-1 in these 1080p pixels).
  title: {color: colors.textHigh, fontWeight: '900', letterSpacing: -1},
  emboldenCopy: {position: 'absolute', left: 0, top: 0, right: 0},
  metaRow: {flexDirection: 'row', alignItems: 'center'},
  chip: {color: colors.textMid, fontWeight: '500'},
  dot: {borderRadius: 4, backgroundColor: colors.textLow},
  // abs centers vertically; in a row that would center the chips across.
  genres: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-start', gap: 6},
  // Border.all's default 1 unit on the 540 canvas: 2 of these pixels.
  genre: {
    borderRadius: 40,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.24)',
    backgroundColor: 'rgba(242,242,240,0.10)',
  },
  // letterSpacing 0.2 on the 540-unit canvas.
  genreText: {color: colors.textMid, letterSpacing: 0.4},
  plot: {color: 'rgba(242,242,240,0.65)'},
});

/**
 * The hero item outside React state: PluginHome changes it on every card it
 * settles on, and as its own state that re-rendered the whole home — the row
 * and every visible card included — for each change. Only HeroFromStore
 * re-renders now.
 */
export interface HeroStore {
  get: () => HeroItem | null;
  set: (item: HeroItem | null) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createHeroStore(): HeroStore {
  let item: HeroItem | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => item,
    set: next => {
      if (next === item) {
        return;
      }
      item = next;
      perf.begin('hero render');
      listeners.forEach(l => l());
    },
    subscribe: listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const HeroFromStore = memo(function HeroFromStore({store, L}: {store: HeroStore; L: HomeLayout}) {
  const item = useSyncExternalStore(store.subscribe, store.get);
  // The hero's own re-render for a new item (set → committed).
  useEffect(() => perf.end('hero render'), [item]);
  return <Hero item={item} L={L} />;
});
