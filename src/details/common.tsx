// Pieces shared by the details layouts (pileus-player details_common.dart).

import React, {createContext, forwardRef, useContext, useEffect, useState} from 'react';
import {Animated, Dimensions, Image, Pressable, StyleSheet, View} from 'react-native';
import {FocusTint, useFocusScale} from '../components/Motion';
import {Text} from '../components/Text';
import {Gradient, GradientName} from '../components/Gradient';
import {Icon, IconName} from '../components/Icon';
import {Rating} from '../components/Rating';
import {EPISODE_KIND_COLOR} from '../core/episodeKind';
import {fullCoverUrl} from '../core/covers';
import {backdropSrc, posterSrc} from '../core/images';
import {colors, px, scaledStyles} from '../theme';

// Ratios of the 1920×1080 canvas, same numbers as details_common.dart.
export const detailsVPadRatio = 12 / 1080;
export const detailsPosterWRatio = 340 / 1920;
export const detailsInfoWRatio = 560 / 1920;
export const detailsGapRatio = 24 / 1920;
export const detailsEpisodeTileHRatio = 100 / 1080;
export const catalogHPadRatio = 56 / 1920;

/**
 * AppScale.contentScale: the scale of the movie, series and episode pages'
 * text and spacing. pileus-player computes it on its 540-unit TV canvas as
 * clamp(sh/1080 × 1.15, floor, 2.4), × 1.12 without a related-titles footer;
 * with sh = 540 that's 0.575 units (the floor wins where it's higher: 0.7 on
 * series pages). Returned in layout units (dp), like H.
 */
export function contentScale(H: number, hasFooter: boolean, floor = 0.55): number {
  const units = Math.min(2.4, Math.max(floor, (540 / 1080) * 1.15)) * (hasFooter ? 1 : 1.12);
  return (H / 540) * units;
}

/**
 * Called once the page's backdrop is on screen (or can't be): the details
 * page keeps its loading cover until then, so the page shows up whole
 * instead of the text first and the picture after.
 */
export const DetailsReady = createContext<() => void>(() => {});

export function Backdrop({url, W, shade}: {url: string; W: number; shade: GradientName}) {
  const ready = useContext(DetailsReady);
  useEffect(() => {
    if (!url) {
      ready();
    }
  }, [url, ready]);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {url ? (
        // Explicit size: Vega doesn't stretch an Image to absoluteFill alone,
        // a backdrop smaller than the screen stayed at its own size.
        <Image
          source={{uri: backdropSrc(url, Math.round(W), true)}}
          style={[StyleSheet.absoluteFill, {width: W, height: Dimensions.get('window').height}]}
          resizeMode="cover"
          onLoad={ready}
          onError={ready}
        />
      ) : null}
      <Gradient name={shade} direction="toBottom" />
    </View>
  );
}

export const BackButton = forwardRef<View, {s: number; onPress: () => void}>(function BackButton({s, onPress}, ref) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      ref={ref}
      accessibilityLabel="Indietro"
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={onPress}
      style={[styles.back, {paddingHorizontal: 16 * s, paddingVertical: 8 * s}]}>
      <FocusTint on={focused} inset={px(2)} style={styles.backFocused} />
      <Icon name="back" size={24 * s} color={focused ? colors.textHigh : colors.textMid} />
      <Text style={[styles.backText, {fontSize: 18 * s}, focused && styles.textOn]}>Indietro</Text>
    </Pressable>
  );
});

export function Poster({
  url,
  title,
  width,
  square = false,
}: {
  url: string;
  title: string;
  width: number;
  /** A music or podcast cover: whole, from the host's large copy. */
  square?: boolean;
}) {
  const height = square ? width : width * 1.5;
  return (
    <View style={[styles.poster, {width, height}]}>
      {url ? (
        <Image
          source={{uri: posterSrc(square ? fullCoverUrl(url) : url, Math.round(width), true)}}
          style={[StyleSheet.absoluteFill, {width, height}]}
          resizeMode="cover"
        />
      ) : (
        <Text style={styles.posterTitle} numberOfLines={4}>
          {title}
        </Text>
      )}
    </View>
  );
}

export function GenreChips({genres, s, max = 4}: {genres: string[]; s: number; max?: number}) {
  if (!genres.length) {
    return null;
  }
  return (
    <View style={styles.genres}>
      {genres.slice(0, max).map(g => (
        <View key={g} style={[styles.genre, {paddingHorizontal: 10 * s, paddingVertical: 4 * s}]}>
          <Text style={[styles.genreText, {fontSize: 15 * s}]}>{g}</Text>
        </View>
      ))}
    </View>
  );
}

/** ★ rating · year · runtime · content-rating badge. */
export function MetaRow({
  rating,
  year,
  runtime,
  contentRating,
  extra,
  kind,
  s,
}: {
  rating: number;
  year: number;
  runtime?: string;
  contentRating?: string;
  extra?: string;
  /** Filler/Riassunto (episodeKindLabel), in its colour. */
  kind?: string;
  s: number;
}) {
  // 18 units: at 16 the meta line of a film came out ~18 px on a 1080p TV.
  const fs = 18 * s;
  return (
    <View style={styles.meta}>
      {rating > 0 ? <Rating value={rating} fs={fs} textStyle={styles.metaMid} /> : null}
      {year > 0 ? <Text style={[styles.metaLow, {fontSize: fs}]}>{year}</Text> : null}
      {runtime ? <Text style={[styles.metaLow, {fontSize: fs}]}>{runtime}</Text> : null}
      {extra ? <Text style={[styles.metaLow, {fontSize: fs}]}>{extra}</Text> : null}
      {kind ? <Text style={[styles.metaKind, {fontSize: fs}]}>{kind}</Text> : null}
      {contentRating ? (
        <View style={[styles.cr, {paddingHorizontal: 7 * s, paddingVertical: 2 * s}]}>
          <Text style={[styles.metaLow, {fontSize: 15 * s}]}>{contentRating}</Text>
        </View>
      ) : null}
    </View>
  );
}

export const PrimaryAction = forwardRef<
  View,
  {label: string; icon: IconName; s: number; preferred?: boolean; onPress: () => void}
>(function PrimaryAction({label, icon, s, preferred, onPress}, ref) {
  const [focused, setFocused] = useState(false);
  const zoom = useFocusScale(focused, 1.05);
  return (
    <Animated.View collapsable={false} style={[styles.actionWrap, {transform: [{scale: zoom}]}]}>
      <Pressable
        ref={ref}
        hasTVPreferredFocus={preferred}
        accessibilityLabel={label}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onPress={onPress}
        style={[styles.action, {paddingHorizontal: 28 * s, paddingVertical: 14 * s, gap: 10 * s}]}>
        <FocusTint on={focused} inset={px(2)} style={styles.actionFocused} />
        <Icon name={icon} size={26 * s} color={focused ? colors.bg : colors.textHigh} />
        <Text style={[styles.actionText, {fontSize: 20 * s}, focused && styles.actionTextFocused]} numberOfLines={1}>
          {label}
        </Text>
      </Pressable>
    </Animated.View>
  );
});

const styles = scaledStyles({
  back: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    borderRadius: 24,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  backFocused: {
    borderColor: colors.primary,
    backgroundColor: 'rgba(124,106,247,0.25)',
    borderWidth: 2,
    borderRadius: 24,
  },
  backText: {color: colors.textMid, fontWeight: '600'},
  textOn: {color: colors.textHigh},
  poster: {
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  posterTitle: {color: colors.textLow, fontSize: 22, textAlign: 'center', padding: 16},
  genres: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
  genre: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.24)',
    backgroundColor: 'rgba(242,242,240,0.08)',
  },
  genreText: {color: 'rgba(255,255,255,0.6)'},
  meta: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 14},
  metaMid: {color: colors.textMid},
  metaLow: {color: 'rgba(255,255,255,0.54)'},
  metaKind: {color: EPISODE_KIND_COLOR, fontWeight: '600'},
  cr: {borderWidth: 1, borderColor: colors.textLow, borderRadius: 4},
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: 12,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: colors.primary,
  },
  actionWrap: {alignSelf: 'flex-start'},
  actionFocused: {backgroundColor: colors.textHigh, borderColor: colors.textHigh, borderWidth: 2, borderRadius: 12},
  actionText: {color: colors.textHigh, fontWeight: '700'},
  actionTextFocused: {color: colors.bg},
});
