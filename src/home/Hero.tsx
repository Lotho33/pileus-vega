// Full-bleed fanart + metadata column of the focused card. Port of the hero
// half of _StandardHomeShell (shell.dart) and HomeHeroBackground.

import React, {memo, useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {Animated, Easing, Image, Platform, StyleSheet, View} from 'react-native';
import {motionOn} from '../core/motion';
import {Text} from '../components/Text';
import {Icon} from '../components/Icon';
import {Gradient} from '../components/Gradient';
import {lowPowerUi, useLowPower} from '../core/lowPower';
import {backdropSrc, posterSrc} from '../core/images';
import {haloCssFilter, haloOffsets, logoDisplaySize, LogoHalo, logoHaloFor, logoUrlOnly} from '../core/logo';
import {behindLogo, Halo, haloFor, haloOpacity, hasEdges, META_SCRIM_W} from '../core/logoHalo';
import * as perf from '../core/perf';
import {colors, scaledStyles} from '../theme';
import type {HomeLayout} from './layout';
import type {HeroItem} from './model';

// TMDB logos are linked at /original (often 2000+ px PNGs): ask for a
// rendition about as wide as the logo box, as meta_zone.dart's posterSrc.
const logoSrc = (logo: string, L: HomeLayout) => posterSrc(logoUrlOnly(logo), L.metaW * 0.65);

/**
 * Where a square cover goes: top right, beside the metadata and above the
 * row, as high as that room. Never wider than about a third of the screen.
 */
export function heroCoverBox(L: HomeLayout) {
  const size = Math.round(Math.min(L.carouselTop - L.metaTop - L.H * 0.02, L.W * 0.32));
  return {size, left: L.W - L.hPad - size, top: L.metaTop};
}

/** URLs the hero will display for `item`, so callers can prefetch them. */
export function heroImageUrls(item: HeroItem, full: HomeLayout): string[] {
  // The same sizes the hero asks for (hardware modesto: the box's).
  const box = lowPowerUi() ? heroBox(full) : null;
  const L = box ? {...full, metaW: box.metaW} : full;
  const out: string[] = [];
  if (item.background && item.square) {
    out.push(backdropSrc(item.background, heroCoverBox(full).size, true));
  } else if (item.background) {
    out.push(backdropSrc(item.background, box ? Math.max(box.width, (box.height * 16) / 9) : L.W, true));
  }
  if (item.logo) {
    out.push(logoSrc(item.logo, L));
  }
  return out;
}

const NO_HALO: LogoHalo = {kind: 'none', strong: false};

/** How far the contract blurs the halo: a sigma of 1.7% of the logo's width. */
const haloSigma = (w: number) => w * 0.017;

/**
 * Where no blur is to be had: copies of the logo in the halo's colour, each so
 * faint that the rim fades where fewer of them overlap. Four close and four
 * a little further out; hardware modesto only four. A pixel or two apart: at
 * the blur's own distances they read as the letters drawn twice.
 */
function haloCopies(h: Halo, w: number, light: boolean) {
  const s = haloSigma(w);
  const diagonal = (r: number) => [-1, 1].flatMap(x => [-1, 1].map(y => ({x: x * r * s, y: y * r * s})));
  const straight = (r: number) =>
    [-1, 1].flatMap(d => [
      {x: d * r * s, y: 0},
      {x: 0, y: d * r * s},
    ]);
  // Along an edge, how many of them reach past it.
  const edge = light ? 2 : 3;
  const opacity = 1 - Math.pow(1 - haloOpacity(h) * EDGE, 1 / edge);
  return (light ? diagonal(0.25) : [...diagonal(0.42), ...straight(0.25)]).map(o => ({...o, opacity}));
}
/** What is left of the halo's opacity at the logo's edge. */
const EDGE = 0.7;

/** The web build's: the logo's shape, blurred; barely on the slow TVs, as their older halo. */
function softCssFilter(h: Halo, w: number, light: boolean): string {
  const c = h.kind === 'light' ? '242,242,240' : '0,0,0';
  return `drop-shadow(0 0 ${light ? 3 : haloSigma(w).toFixed(1)}px rgba(${c},${haloOpacity(h).toFixed(2)}))`;
}

/** The logo waits this long at most for the copies behind it. */
const COPIES_MS = 150;

/**
 * The title logo: invisible until decoded, then shown at once (no fade, as
 * meta_zone.dart's _LogoWidget); the title text if it fails (e.g. an SVG,
 * which Image can't decode). A logo that would vanish over what is behind it
 * (core/logoHalo.ts) gets a halo in its own shape: faint copies, a CSS
 * shadow on the web build. With a server that doesn't measure the contour,
 * the halo of before: tinted copies shifted by 1–2 units. Either is settled
 * when the logo shows and stays: measurements that come later wait for the
 * next time.
 *
 * `titled`: this title was already up as text when its logo became known (the
 * first card, whose logo comes with its details). The text stays until the
 * logo is ready, or the title went blank in between.
 */
function HeroLogo({item, L, titled}: {item: HeroItem; L: HomeLayout; titled: boolean}) {
  const [state, setState] = useState<'loading' | 'ok' | 'failed'>('loading');
  const t0 = useRef(Date.now());
  // Hardware modesto, older halo: no copies (four more pictures) — on the web
  // build a CSS drop shadow instead, cheap even there.
  const light = useLowPower();
  // Decided while the logo loads, then left alone. `ruled`: by the contour.
  const ruled = useRef<{halo: Halo | null} | null>(null);
  const seen = useRef(item.logoMeta);
  // The logo shows together with the copies behind it, not before them.
  const loaded = useRef(new Set<number>());
  const wait = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (wait.current && clearTimeout(wait.current)), []);
  if (state === 'failed') {
    return <HeroTitle item={item} L={L} />;
  }
  const size = logoDisplaySize(item.logo, item.logoMeta, L.metaW * 0.65, L.zTitleH);
  const uri = logoSrc(item.logo, L);
  if (state !== 'ok') {
    const m = item.logoMeta;
    seen.current = m;
    ruled.current =
      item.logoPicture && hasEdges(m) ? {halo: haloFor(m, behindLogo(m, size.w / L.W, item.logoPicture, light))} : null;
  }
  const soft = ruled.current?.halo;
  const copies = soft && Platform.OS !== 'web' ? haloCopies(soft, size.w, light) : [];
  const halo = ruled.current ? NO_HALO : logoHaloFor(item.logo, seen.current);
  const tint = halo.kind === 'light' ? colors.textHigh : '#000';
  const css = Platform.OS !== 'web' ? undefined : soft ? softCssFilter(soft, size.w, light) : haloCssFilter(halo);
  const show = () => {
    if (state === 'loading') {
      perf.sample('hero logo', Date.now() - t0.current);
      setState('ok');
    }
  };
  // The logo is number -1, the copies count from 0.
  const arrived = (n: number) => {
    loaded.current.add(n);
    if (loaded.current.has(-1)) {
      if (copies.every((_, i) => loaded.current.has(i))) {
        show();
      } else {
        wait.current = wait.current ?? setTimeout(() => setState('ok'), COPIES_MS);
      }
    }
  };
  const logo = (
    <View style={[{width: size.w, height: size.h}, state !== 'ok' && styles.hidden]}>
      {copies.map((o, i) => (
        <Image
          key={i}
          source={{uri}}
          style={[
            StyleSheet.absoluteFill,
            {
              opacity: o.opacity,
              tintColor: soft?.kind === 'light' ? colors.textHigh : '#000',
              transform: [{translateX: o.x}, {translateY: o.y}],
            },
          ]}
          resizeMode="contain"
          onLoad={() => arrived(i)}
          onError={() => arrived(i)}
        />
      ))}
      {state === 'ok' && !light && !css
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
        // react-native-web passes `filter` to CSS; not a React Native style.
        style={css ? [StyleSheet.absoluteFill, {filter: css} as object] : StyleSheet.absoluteFill}
        resizeMode="contain"
        onLoad={() => arrived(-1)}
        onError={() => setState('failed')}
      />
    </View>
  );
  if (!titled) {
    return logo;
  }
  // Same tree before and after: the picture never remounts.
  return (
    <View style={styles.titled}>
      {logo}
      {state === 'loading' ? (
        <View style={styles.titleOver}>
          <HeroTitle item={item} L={L} />
        </View>
      ) : null}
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

// Vega's image loader fires onError once per mount and never retries, so a
// fanart the server refused once ("busy" /img, a 500, a file gone upstream)
// stayed missing for the whole title: the effect that arms the request only
// runs on a new url. As Cards' CardImage, retry with a nonce in the source — a
// new URI is the only thing that asks for the picture again — then leave the
// hero flat instead of looping forever.
const IMAGE_RETRIES = 2;
const IMAGE_RETRY_MS = 400;

interface Layer {
  url: string;
  opacity: Animated.Value;
  loaded: boolean;
  t0: number;
  /** Failed loads so far, as CardImage's fails. */
  fails: number;
  /** Bumped on every retry, so the URI changes and it is fetched again. */
  nonce: number;
}

/** The layer's picture: `backdropSrc`, under a fresh query once it has failed. */
function layerSrc(layer: Layer, imgW: number): string {
  const uri = backdropSrc(layer.url, imgW, true);
  return layer.nonce ? `${uri}${uri.includes('?') ? '&' : '?'}r=${layer.nonce}` : uri;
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
const HeroBackground = memo(function HeroBackground({
  url,
  W,
  H,
  boxed = false,
}: {
  url: string;
  W: number;
  H: number;
  /** In the hardware-modesto box: 16:9 picture anchored at its top. */
  boxed?: boolean;
}) {
  // Boxed, the frame is wider than the 16:9 backdrop (~2.4:1): the picture
  // fills its width and what doesn't fit goes off the bottom only, so heads
  // and titles at the top stay whole (pileus-player's confined hero, the
  // same). Full screen: the frame itself, as before.
  const imgW = boxed ? Math.max(W, (H * 16) / 9) : W;
  const imgH = boxed ? (imgW * 9) / 16 : H;
  const imgLeft = boxed ? (W - imgW) / 2 : 0;
  const [layers, setLayers] = useState<Layer[]>([]);
  // A retry per layer that failed, keyed by the layer: dropping one (a new
  // url, an unmount) drops its pending retry with it.
  const retries = useRef(new Map<Layer, ReturnType<typeof setTimeout>>());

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
      return [...shown, {url, opacity: new Animated.Value(0), loaded: false, t0: Date.now(), fails: 0, nonce: 0}];
    });
    // A new url (or the unmount) abandons every layer below: their retries
    // would ask for a picture that is off-screen by now.
    const pending = retries.current;
    return () => {
      pending.forEach(t => clearTimeout(t));
      pending.clear();
    };
  }, [url]);

  const errored = (layer: Layer) => {
    layer.fails += 1;
    const pending = retries.current.get(layer);
    if (pending) {
      clearTimeout(pending);
      retries.current.delete(layer);
    }
    if (layer.fails > IMAGE_RETRIES) {
      // Out of retries: the hero stays flat, as before, instead of looping.
      setLayers(ls => ls.filter(l => l !== layer));
      return;
    }
    const n = layer.fails;
    retries.current.set(
      layer,
      setTimeout(() => {
        retries.current.delete(layer);
        // The key stays the layer's url, so the frame it fades in on doesn't
        // remount: only the picture's URI changes.
        setLayers(ls => ls.map(l => (l === layer ? {...l, nonce: n} : l)));
      }, IMAGE_RETRY_MS * n),
    );
  };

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
            source={{uri: layerSrc(layer, imgW)}}
            // Explicit size: with absoluteFill alone Vega drew a backdrop smaller
            // than the screen at its own size, a framed picture top right.
            style={{width: imgW, height: imgH, marginLeft: imgLeft}}
            resizeMode="cover"
            onLoad={() => onLoad(layer)}
            onError={() => errored(layer)}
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
      <Gradient name="heroMeta" direction="toRight" style={{width: W * META_SCRIM_W}} />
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

/**
 * Hardware modesto (pileus-player's "performance" hero, shell.dart): a flat
 * background, no full-screen scrims, and the fanart in a rounded box top
 * right, beside a slightly narrower metadata column — a fraction of the
 * pixels to fetch, decode and composite.
 */
function heroBox(L: HomeLayout) {
  const metaW = L.W * 0.38;
  const left = L.hPad + metaW + L.W * 0.025;
  const top = L.metaTop + L.H * 0.022;
  // Dips about 30% into the carousel title's top padding, never its text.
  const bottom = Math.min(L.H, Math.max(0, L.carouselTop + L.headerH * 0.3));
  return {metaW, left, top, width: L.W - L.hPad - left, height: Math.max(0, bottom - top)};
}

export const Hero = memo(function Hero({item, L: full}: {item: HeroItem | null; L: HomeLayout}) {
  const light = useLowPower();
  const box = light ? heroBox(full) : null;
  const L = box ? {...full, metaW: box.metaW} : full;
  const left = L.hPad;
  const metaIn = useMetaIn(item?.key ?? '', !!item?.metaFade);
  const cover = heroCoverBox(full);
  const wide = item?.square ? '' : item?.background ?? '';
  // The last title drawn as text, for want of a logo.
  const asText = useRef('');
  if (item && !item.logo) {
    asText.current = item.key;
  }
  return (
    <View style={[StyleSheet.absoluteFill, box && styles.lightBg]} pointerEvents="none">
      {box ? (
        <View style={[styles.box, {left: box.left, top: box.top, width: box.width, height: box.height}]}>
          <HeroBackground url={wide} W={box.width} H={box.height} boxed />
        </View>
      ) : (
        <>
          <HeroBackground url={wide} W={L.W} H={L.H} />
          <HeroScrims W={L.W} />
        </>
      )}
      {item?.square && item.background ? (
        <View style={[styles.box, {left: cover.left, top: cover.top, width: cover.size, height: cover.size}]}>
          <HeroBackground url={item.background} W={cover.size} H={cover.size} />
        </View>
      ) : null}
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
            {item.logo ? (
              <HeroLogo key={`${item.key} ${item.logo}`} item={item} L={L} titled={asText.current === item.key} />
            ) : (
              <HeroTitle item={item} L={L} />
            )}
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
  // A touch lighter than colors.bg (shell.dart's 0xFF181528): near-black
  // made a dark logo, with no halo here, hard to read.
  lightBg: {backgroundColor: '#181528'},
  box: {position: 'absolute', borderRadius: 16, overflow: 'hidden'},
  hidden: {opacity: 0},
  titled: {flex: 1, justifyContent: 'center'},
  titleOver: {position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, justifyContent: 'center'},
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
