// Poster (2:3) and landscape (16:9) cards — focus cue is a primary-colored
// border plus a slight scale, no glow (same as pileus-player's poster_card).
//
// Sizes: pileus-player's TV canvas is 540 units tall, so its plain values
// (radius 8, border 3, badge offset 8…) are twice that in the 1080p pixels
// these sheets are written in; AppScale.space() values are already 1080p.

import React, {forwardRef, memo, useEffect, useRef, useState} from 'react';
import {Animated, Image, Pressable, StyleSheet, View} from 'react-native';
import {useFocusScale} from '../components/Motion';
import {Text} from '../components/Text';
import {Gradient} from '../components/Gradient';
import {Icon} from '../components/Icon';
import {cardPosterSrc, posterSrc} from '../core/images';
import {colors, px, scaledStyles} from '../theme';
import {sportAccentColor} from '../details/live';
import {FOCUS_SCALE_CARD as FOCUS_SCALE} from './layout';
import {useLowPower} from '../core/lowPower';
import {motionOn} from '../core/motion';
import type {CardModel} from './model';

interface CardProps {
  card: CardModel;
  width: number;
  height: number;
  preferred: boolean;
  /** Focus look without focus (the side nav is open over the row). */
  highlight?: boolean;
  /**
   * The row's word on which card looks focused, when it has one: set on
   * the key press, so the card left behind drops its border as the row
   * starts sliding instead of a few frames later, when the focus change
   * comes back from native (it slid away still lit).
   */
  lit?: boolean;
  /** Title under the poster, two lines at this size (details footer). */
  captionFs?: number;
  onFocus: () => void;
  onBlur?: () => void;
  /** The picture is in (or failed, or there's none): the row's reveal. */
  onImage?: () => void;
  onPress: () => void;
  /** Select held (context menu). */
  onLongPress?: () => void;
}

/** Under this a picture counts as already there: shown at once, no fade. */
const INSTANT_MS = 90;
const IMAGE_FADE_MS = 200;
// Vega's image loader fires onError once per mount and never retries, so a
// transient /img failure ("busy", core/images) left the tile dark until the
// cell was remounted (CarouselRow keys cells by card key). Retry with a nonce
// in the source — a new URI is the only thing that asks for the picture
// again — then fall back to the title instead of a black tile.
const IMAGE_RETRIES = 2;
const IMAGE_RETRY_MS = 400;

/** The same picture under a fresh query: a new URI, so it is fetched again. */
function retrySrc(uri: string, n: number): string {
  return `${uri}${uri.includes('?') ? '&' : '?'}r=${n}`;
}

/**
 * A card's picture: fades in when it arrives late instead of popping onto
 * the dark tile, and reports when it's done (CarouselRow waits for the
 * visible ones before showing the row).
 */
function CardImage({
  uri,
  title,
  width,
  height,
  onDone,
}: {
  uri: string;
  title: string;
  width: number;
  height: number;
  onDone?: () => void;
}) {
  const t0 = useRef(Date.now()).current;
  const opacity = useRef(new Animated.Value(motionOn('imageFade') ? 0 : 1)).current;
  const done = useRef(onDone);
  done.current = onDone;
  const fails = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [src, setSrc] = useState(uri);
  const [failed, setFailed] = useState(false);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const errored = () => {
    done.current?.();
    fails.current += 1;
    if (fails.current > IMAGE_RETRIES) {
      setFailed(true);
      return;
    }
    const n = fails.current;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setSrc(retrySrc(uri, n)), IMAGE_RETRY_MS * n);
  };
  const loaded = () => {
    done.current?.();
    if (!motionOn('imageFade') || Date.now() - t0 < INSTANT_MS) {
      opacity.setValue(1);
      return;
    }
    Animated.timing(opacity, {toValue: 1, duration: IMAGE_FADE_MS, useNativeDriver: true}).start();
  };
  if (failed) {
    return <Placeholder title={title} />;
  }
  return (
    // The fade on a view around the image, not on the image: Vega's image
    // doesn't take an animated opacity (the device log said "Unknown Prop:
    // opacity" on every frame of every fade).
    <Animated.View collapsable={false} style={[StyleSheet.absoluteFill, {width, height, opacity}]}>
      <Image source={{uri: src}} style={{width, height}} resizeMode="cover" onLoad={loaded} onError={errored} />
    </Animated.View>
  );
}

/** Calls `onDone` once on mount: a card with no picture has nothing to wait for. */
function NoImage({onDone}: {onDone?: () => void}) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => done.current?.(), []);
  return null;
}

function Placeholder({title}: {title: string}) {
  return (
    <View style={[StyleSheet.absoluteFill, styles.placeholder]}>
      <Text style={styles.placeholderText} numberOfLines={3}>
        {title}
      </Text>
    </View>
  );
}

// live_card.dart _LiveBadge (on air) / _StartBadge (when it starts), top right.
function LiveBadges({card}: {card: CardModel}) {
  if (card.badge) {
    return (
      <View style={[styles.badge, styles.liveBadge]}>
        <View style={styles.liveDot} />
        <Text style={styles.liveText}>{card.badge}</Text>
      </View>
    );
  }
  if (card.when) {
    return (
      <View style={[styles.badge, styles.when]}>
        <Icon name="schedule" size={px(28)} color="rgba(255,255,255,0.7)" />
        <Text style={styles.whenText}>{card.when}</Text>
      </View>
    );
  }
  return null;
}

// Refs reach the Pressable so rows can move focus explicitly (core/focus).
export const PosterCard = memo(
  forwardRef<View, CardProps>(function PosterCard(p, ref) {
    const [focused, setFocused] = useState(false);
    const light = useLowPower();
    const lit = (p.lit ?? focused) || !!p.highlight;
    const zoom = useFocusScale(lit && !light, FOCUS_SCALE);
    const poster = (
      <Animated.View collapsable={false} style={light ? null : {transform: [{scale: zoom}]}}>
        <Pressable
          ref={ref}
          hasTVPreferredFocus={p.preferred}
          accessibilityLabel={p.card.by ? `${p.card.title}, ${p.card.by}` : p.card.title}
          onFocus={() => {
            // The row already says how the card looks (`lit`, moved on the key
            // press): tracking the native focus as well re-rendered the card a
            // frame after every step, for a look that was already the right one.
            if (p.lit === undefined) {
              setFocused(true);
            }
            p.onFocus();
          }}
          onBlur={() => {
            if (p.lit === undefined) {
              setFocused(false);
            }
            p.onBlur?.();
          }}
          onPress={p.onPress}
          onLongPress={p.onLongPress}
          style={[
            styles.frame,
            {width: p.width, height: p.height},
            // The border at once; the scale eases in (the wrapper above).
            // Hardware modesto: the border only, no scale.
            lit && styles.focusedFlat,
          ]}>
          <View style={styles.clip}>
            {p.card.image && p.card.square ? (
              // A square cover, whole: cropped to 2:3 it lost a third of itself.
              <>
                <View style={{width: p.width - 2 * px(6), height: p.width - 2 * px(6)}}>
                  <CardImage
                    uri={posterSrc(p.card.image, Math.round(p.width), true)}
                    title={p.card.title}
                    width={p.width - 2 * px(6)}
                    height={p.width - 2 * px(6)}
                    onDone={p.onImage}
                  />
                </View>
                {p.captionFs ? null : (
                  <Text style={styles.squareTitle} numberOfLines={3}>
                    {p.card.title}
                  </Text>
                )}
              </>
            ) : p.card.image ? (
              // The picture fills the frame's inside, not the whole card: sized
              // to the card it ran 12 px past the clip, losing a strip at the
              // right and bottom.
              <CardImage
                uri={cardPosterSrc(p.card.image, Math.round(p.width))}
                title={p.card.title}
                width={p.width - 2 * px(6)}
                height={p.height - 2 * px(6)}
                onDone={p.onImage}
              />
            ) : (
              <>
                <Placeholder title={p.card.title} />
                <NoImage onDone={p.onImage} />
              </>
            )}
            {p.card.badge ? <LiveBadges card={p.card} /> : null}
            {p.card.langs?.length ? (
              <View style={styles.langs}>
                {p.card.langs.map(b => (
                  <Text key={b.label} style={[styles.langPill, {backgroundColor: b.color}]}>
                    {b.label}
                  </Text>
                ))}
              </View>
            ) : null}
            {p.card.rel ? (
              <Text style={[styles.relPill, {maxWidth: p.width - px(24)}]} numberOfLines={1} ellipsizeMode="tail">
                {p.card.rel}
              </Text>
            ) : p.card.subtype ? (
              <Text style={[styles.pill, styles.subtype]}>{p.card.subtype}</Text>
            ) : null}
            {p.card.flag ? (
              <View style={styles.flagWrap}>
                <Text style={styles.flag} numberOfLines={1}>
                  {p.card.flag}
                </Text>
              </View>
            ) : null}
          </View>
        </Pressable>
      </Animated.View>
    );
    if (!p.captionFs) {
      return poster;
    }
    // Always two lines tall: a one-line title must not change the card's
    // height, or the row's vertical centering shifts that card against its
    // neighbours. The fixed height sits on a wrapper, not on the Text: with
    // the height on the Text itself Vega laid all the lines out and clipped
    // them, so a longer title lost its "…".
    return (
      <View style={{width: p.width}}>
        {poster}
        <View style={[styles.caption2Box, {height: p.captionFs * 1.3 * 2}]}>
          <Text
            style={[
              styles.caption2,
              {fontSize: p.captionFs, lineHeight: p.captionFs * 1.3},
              (p.lit ?? focused) && styles.caption2On,
            ]}
            numberOfLines={p.card.by ? 1 : 2}
            ellipsizeMode="tail">
            {p.card.title}
          </Text>
          {p.card.by ? (
            <Text
              style={[
                styles.caption2,
                styles.caption2By,
                {fontSize: p.captionFs * 0.86, lineHeight: p.captionFs * 1.3},
              ]}
              numberOfLines={1}
              ellipsizeMode="tail">
              {p.card.by}
            </Text>
          ) : null}
        </View>
      </View>
    );
  }),
);

export const LandscapeCard = memo(
  forwardRef<View, CardProps>(function LandscapeCard(p, ref) {
    const [focused, setFocused] = useState(false);
    const light = useLowPower();
    const c = p.card;
    const on = (p.lit ?? focused) || !!p.highlight;
    const zoom = useFocusScale(on && !light, FOCUS_SCALE);
    return (
      // Scaled about the bottom edge (Alignment.bottomCenter): the scale
      // works from the middle, so the card is lifted by half its growth.
      <Animated.View
        collapsable={false}
        style={
          light
            ? null
            : {
                transform: [
                  {
                    translateY: zoom.interpolate({
                      inputRange: [1, FOCUS_SCALE],
                      outputRange: [0, (-p.height * (FOCUS_SCALE - 1)) / 2],
                    }),
                  },
                  {scale: zoom},
                ],
              }
        }>
        <Pressable
          ref={ref}
          hasTVPreferredFocus={p.preferred}
          accessibilityLabel={c.title}
          onFocus={() => {
            // The row already says how the card looks (`lit`, moved on the key
            // press): tracking the native focus as well re-rendered the card a
            // frame after every step, for a look that was already the right one.
            if (p.lit === undefined) {
              setFocused(true);
            }
            p.onFocus();
          }}
          onBlur={() => {
            if (p.lit === undefined) {
              setFocused(false);
            }
            p.onBlur?.();
          }}
          onPress={p.onPress}
          onLongPress={p.onLongPress}
          style={[styles.landscapeFrame, {width: p.width, height: p.height}]}>
          <View style={styles.landscapeClip}>
            {c.image ? (
              <CardImage
                uri={posterSrc(c.image, Math.round(p.width), true)}
                title={c.title}
                width={p.width}
                height={p.height}
                onDone={p.onImage}
              />
            ) : (
              <>
                <Placeholder title={c.title} />
                <NoImage onDone={p.onImage} />
              </>
            )}
            {/* "Nuovo episodio" at the top: the bottom holds title and progress. */}
            {c.flag ? (
              <View style={styles.flagTopWrap}>
                <Text style={[styles.flag, styles.flagTop]} numberOfLines={1}>
                  {c.flag}
                </Text>
              </View>
            ) : null}
            <View style={styles.caption}>
              <Gradient name="captionFade" direction="toBottom" />
              <View style={[styles.captionBody, c.progress > 0 && styles.captionWithBar]}>
                {c.overline ? (
                  <Text style={styles.overline} numberOfLines={1}>
                    {c.overline}
                  </Text>
                ) : null}
                <Text style={styles.cardTitle} numberOfLines={2}>
                  {c.title}
                </Text>
                {c.progressLabel ? (
                  <Text style={styles.progressLabel} numberOfLines={1}>
                    {c.progressLabel}
                  </Text>
                ) : null}
              </View>
              {c.progress > 0 ? (
                <View style={styles.track}>
                  <View style={[styles.bar, {width: `${c.progress * 100}%`}]} />
                </View>
              ) : null}
            </View>
            <LiveBadges card={c} />
          </View>
          {/* continue_watching.dart: the ring is drawn over the picture, which
          keeps filling the whole card. */}
          {on ? <View style={styles.ring} pointerEvents="none" /> : null}
        </Pressable>
      </Animated.View>
    );
  }),
);

/**
 * A live catalog's home card (live_card.dart _LiveCardView): 16:9 picture or
 * a sport-tinted placeholder, bottom fade, title bottom left, a 3-unit
 * accent strip, LIVE / start badge top right; focused: 1.05 and an accent
 * border.
 */
export const LiveCard = memo(
  forwardRef<View, CardProps>(function LiveCard(p, ref) {
    const [focused, setFocused] = useState(false);
    const light = useLowPower();
    const c = p.card;
    const on = (p.lit ?? focused) || !!p.highlight;
    const zoom = useFocusScale(on && !light, 1.05);
    const accent = sportAccentColor(c.sport ?? '');
    return (
      <Animated.View collapsable={false} style={light ? null : {transform: [{scale: zoom}]}}>
        <Pressable
          ref={ref}
          hasTVPreferredFocus={p.preferred}
          accessibilityLabel={c.title}
          onFocus={() => {
            // The row already says how the card looks (`lit`, moved on the key
            // press): tracking the native focus as well re-rendered the card a
            // frame after every step, for a look that was already the right one.
            if (p.lit === undefined) {
              setFocused(true);
            }
            p.onFocus();
          }}
          onBlur={() => {
            if (p.lit === undefined) {
              setFocused(false);
            }
            p.onBlur?.();
          }}
          onPress={p.onPress}
          onLongPress={p.onLongPress}
          style={{width: p.width, height: p.height}}>
          <View style={styles.liveClip}>
            {c.image ? (
              <CardImage
                uri={posterSrc(c.image, Math.round(p.width), true)}
                title={c.title}
                width={p.width}
                height={p.height}
                onDone={p.onImage}
              />
            ) : (
              <>
                <View style={[StyleSheet.absoluteFill, styles.livePlaceholder, {backgroundColor: hexA(accent, 0.22)}]}>
                  <Icon name="tv" size={px(112)} color="rgba(255,255,255,0.85)" />
                </View>
                <NoImage onDone={p.onImage} />
              </>
            )}
            <Gradient name="liveCardFade" direction="toBottom" style={StyleSheet.absoluteFill} />
            <View style={[styles.liveStrip, {backgroundColor: accent}]} />
            <Text style={styles.liveTitle} numberOfLines={2}>
              {c.title}
            </Text>
            <LiveBadges card={c} />
          </View>
          <View pointerEvents="none" style={[styles.liveRing, {borderColor: on ? hexA(accent, 0.9) : 'transparent'}]} />
        </Pressable>
      </Animated.View>
    );
  }),
);

function hexA(hex: string, a: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

const styles = scaledStyles({
  // poster_card.dart: radius 8, border 3, picture clipped at 6 (×2).
  frame: {borderRadius: 16, borderWidth: 6, borderColor: 'transparent'},
  focusedFlat: {borderColor: colors.primary},
  clip: {flex: 1, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.surface2},
  // continue_watching.dart: radius 10 (×2), the focus scale grows from the
  // bottom edge, so the card rises out of the row instead of spreading
  // over the header above it.
  landscapeFrame: {borderRadius: 20},
  landscapeClip: {flex: 1, borderRadius: 20, overflow: 'hidden', backgroundColor: '#1A1A2A'},
  ring: {...StyleSheet.absoluteFillObject, borderRadius: 20, borderWidth: 6, borderColor: colors.primary},
  caption2Box: {marginTop: 8, overflow: 'hidden'},
  caption2: {color: colors.textMid, fontWeight: '500', textAlign: 'center'},
  caption2By: {color: colors.textLow},
  caption2On: {color: colors.textHigh},
  // _PosterFallback: 12 type, 8 padding (×2).
  placeholder: {alignItems: 'center', justifyContent: 'center', padding: 16},
  squareTitle: {color: colors.textHigh, fontSize: 24, fontWeight: '600', paddingHorizontal: 14, paddingTop: 12},
  placeholderText: {color: colors.textLow, fontSize: 24, textAlign: 'center'},
  caption: {position: 'absolute', left: 0, right: 0, bottom: 0},
  // Padding 8/16/8/10, 8/20/8/14 with a progress bar (×2); type sizes are
  // AppScale.space values, already 1080p.
  captionBody: {paddingHorizontal: 16, paddingTop: 32, paddingBottom: 20},
  captionWithBar: {paddingTop: 40, paddingBottom: 28},
  // 11/16/11 → 15/20/15 (1080p): the smallest text on the home.
  overline: {color: colors.textMid, fontSize: 15, fontWeight: '600', letterSpacing: 0.3, marginBottom: 4},
  cardTitle: {color: colors.textHigh, fontSize: 20, fontWeight: '700'},
  progressLabel: {color: 'rgba(255,255,255,0.7)', fontSize: 15, fontWeight: '500', marginTop: 6},
  track: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 10,
    backgroundColor: 'rgba(242,242,240,0.22)',
  },
  bar: {height: '100%', backgroundColor: colors.primary},
  // live_card.dart (dp of the 540 canvas, ×2): badges 12 from the corner,
  // padding 10/4, radius 6; LIVE 15 w700 on red with an 8 dot.
  badge: {
    position: 'absolute',
    top: 24,
    right: 24,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderRadius: 12,
  },
  liveBadge: {backgroundColor: '#F44336'},
  liveDot: {width: 16, height: 16, borderRadius: 8, backgroundColor: '#fff'},
  liveText: {color: '#fff', fontSize: 30, fontWeight: '700', letterSpacing: 1.6},
  when: {
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.24)',
    backgroundColor: 'rgba(0,0,0,0.72)',
  },
  whenText: {color: '#fff', fontSize: 30, fontWeight: '700', letterSpacing: 0.6},
  // _LiveCardView: radius 12, focus border 2.5 in the accent, scale 1.05,
  // accent strip 3 tall, title 16 from the edges at 22/1080 of the height
  // (clamped 11–30 units) w700.
  liveClip: {flex: 1, borderRadius: 24, overflow: 'hidden', backgroundColor: colors.surface2},
  livePlaceholder: {alignItems: 'center', justifyContent: 'center'},
  liveStrip: {position: 'absolute', left: 0, right: 0, bottom: 0, height: 6},
  liveTitle: {
    position: 'absolute',
    left: 32,
    right: 32,
    bottom: 32,
    color: '#fff',
    fontSize: 22,
    lineHeight: 28.6,
    fontWeight: '700',
    textShadowColor: '#000',
    textShadowRadius: 8,
  },
  liveRing: {...StyleSheet.absoluteFillObject, borderRadius: 24, borderWidth: 5},
  // poster_card.dart _StatusPill: type max(8, 10/1080·h) on the 540 canvas
  // (16 here), padding 6/2 of 1080, radius 4 and 8 from the corner (×2).
  pill: {
    position: 'absolute',
    top: 16,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    overflow: 'hidden',
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  // Up to 5 language pills stacked under each other, clear of the subtype
  // pill on the left.
  langs: {position: 'absolute', top: 16, right: 16, alignItems: 'flex-end', gap: 6},
  langPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    overflow: 'hidden',
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  // related_carousel.dart's label: 6 from the corner, padding 7/3, radius 5,
  // type 8.6 on the 540 canvas, accent background (×2 here).
  relPill: {
    position: 'absolute',
    top: 12,
    left: 12,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: colors.primary,
    color: colors.textHigh,
    fontSize: 17.2,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  subtype: {left: 16, backgroundColor: 'rgba(167,139,250,0.9)'},
  // card_badge.dart: a strip at the bottom centre (the top corners hold
  // the type and language pills).
  flagWrap: {position: 'absolute', left: 8, right: 8, bottom: 0, alignItems: 'center'},
  flagTopWrap: {position: 'absolute', left: 8, right: 8, top: 0, alignItems: 'center', zIndex: 1},
  flagTop: {borderTopLeftRadius: 0, borderTopRightRadius: 0, borderBottomLeftRadius: 9, borderBottomRightRadius: 9},
  flag: {
    paddingHorizontal: 18,
    paddingVertical: 6,
    borderTopLeftRadius: 9,
    borderTopRightRadius: 9,
    overflow: 'hidden',
    backgroundColor: colors.primary,
    color: '#fff',
    fontSize: 22,
    fontWeight: '700',
  },
});
