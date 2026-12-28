// What is inside something to listen to (pileus-player's TvAudioList): an
// album, a playlist or a podcast is a list, OK plays from there on; an artist
// or a genre is rows of covers, by section.

import React, {forwardRef, useEffect, useMemo, useRef, useState} from 'react';
import {FlatList, Image, Pressable, View} from 'react-native';
import {FocusTint} from '../components/Motion';
import {Text} from '../components/Text';
import {focusSoon} from '../core/focus';
import {posterSrc} from '../core/images';
import type {CatalogItem} from '../gen/media';
import type {HomeLayout} from '../home/layout';
import type {CardModel} from '../home/model';
import {colors, px, scaledStyles} from '../theme';
import {AudioShelves, Shelf} from './AudioShelves';
import {audioCard, byLine, lengthOf} from './request';

const TILE_H = 88 / 1080;

const Track = forwardRef<
  View,
  {item: CatalogItem; index: number; h: number; preferred: boolean; onFocus: () => void; onPress: () => void}
>(function Track({item, index, h, preferred, onFocus, onPress}, ref) {
  const [on, setOn] = useState(false);
  const by = item.mediaType === 'podcast' ? item.extra?.air_date?.slice(0, 10) ?? '' : byLine(item);
  const cover = Math.round(h * 0.68);
  return (
    <Pressable
      ref={ref}
      hasTVPreferredFocus={preferred}
      accessibilityLabel={item.title}
      onFocus={() => {
        setOn(true);
        onFocus();
      }}
      onBlur={() => setOn(false)}
      onPress={onPress}
      style={[styles.tile, {height: h - px(6), marginBottom: px(6)}]}>
      <FocusTint on={on} inset={px(2)} style={styles.tileOn} />
      <Text style={[styles.num, {fontSize: h * 0.26}]}>{index + 1}</Text>
      {item.posterUrl ? (
        <Image
          source={{uri: posterSrc(item.posterUrl, cover, true)}}
          style={[styles.cover, {width: cover, height: cover}]}
        />
      ) : (
        <View style={[styles.cover, {width: cover, height: cover}]} />
      )}
      <View style={styles.names}>
        <Text style={[styles.title, {fontSize: h * 0.27}]} numberOfLines={1}>
          {item.title}
        </Text>
        {by ? (
          <Text style={[styles.by, {fontSize: h * 0.21}]} numberOfLines={1}>
            {by}
          </Text>
        ) : null}
      </View>
      <Text style={[styles.by, {fontSize: h * 0.23}]}>{lengthOf(item)}</Text>
    </Pressable>
  );
});

export function AudioFolder({
  pluginId,
  items,
  L,
  height,
  refocus,
  startAt,
  onFocusItem,
  onOpen,
}: {
  pluginId: string;
  items: CatalogItem[];
  L: HomeLayout;
  /** The list's viewport. */
  height: number;
  /** Bumped when what was on top (the player) closes. */
  refocus: number;
  startAt: number;
  onFocusItem: (index: number) => void;
  onOpen: (card: CardModel, among?: CatalogItem[]) => void;
}) {
  const list = useRef<FlatList<CatalogItem>>(null);
  const refs = useRef(new Map<number, View>());
  const at = useRef(Math.min(startAt, items.length - 1));
  const tracks = items.every(i => !i.isDir);
  const h = Math.round(L.H * TILE_H);
  const scrollTo = (i: number, animated: boolean) =>
    list.current?.scrollToOffset({offset: Math.max(0, i * h - height * 0.3), animated});

  useEffect(() => {
    if (tracks) {
      scrollTo(at.current, false);
      return focusSoon(() => refs.current.get(at.current) ?? refs.current.get(0));
    }
    // On arrival and when the player closes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracks, refocus]);

  const sections = useMemo(() => {
    const by = new Map<string, CatalogItem[]>();
    for (const i of tracks ? [] : items) {
      const k = i.isDir ? i.extra?.section || '' : '#songs';
      by.set(k, [...(by.get(k) ?? []), i]);
    }
    return [...by].map(([k, of]) => ({
      items: of,
      shelf: {
        id: k || '#other',
        title: k === '#songs' ? 'Brani popolari' : k || 'Playlist e album',
        cards: of.map(i => audioCard(pluginId, i)),
      } as Shelf,
    }));
  }, [items, tracks, pluginId]);
  const back = useMemo(() => ({token: refocus, restore: true}), [refocus]);

  if (!tracks) {
    return (
      <AudioShelves
        shelves={sections.map(s => s.shelf)}
        L={L}
        inactive={false}
        refocus={back}
        onPress={(s, i) => onOpen(s.cards[i], sections.find(x => x.shelf.id === s.id)?.items)}
      />
    );
  }
  return (
    <FlatList
      ref={list}
      data={items}
      keyExtractor={(i, n) => `${n}:${i.id}`}
      getItemLayout={(_, index) => ({length: h, offset: h * index, index})}
      scrollEnabled={false}
      initialNumToRender={12}
      initialScrollIndex={at.current > 3 ? at.current - 3 : undefined}
      maxToRenderPerBatch={8}
      updateCellsBatchingPeriod={50}
      windowSize={5}
      contentContainerStyle={{paddingHorizontal: L.hPad, paddingBottom: px(32)}}
      renderItem={({item, index}) => (
        <Track
          ref={(v: View | null) => {
            if (v) {
              refs.current.set(index, v);
            } else {
              refs.current.delete(index);
            }
          }}
          item={item}
          index={index}
          h={h}
          preferred={index === startAt}
          onFocus={() => {
            at.current = index;
            onFocusItem(index);
            scrollTo(index, true);
          }}
          onPress={() => onOpen(audioCard(pluginId, item), items)}
        />
      )}
    />
  );
}

const styles = scaledStyles({
  tile: {flexDirection: 'row', alignItems: 'center', borderRadius: 16, paddingHorizontal: 20, gap: 20},
  tileOn: {
    borderRadius: 16,
    borderWidth: 2,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderColor: 'rgba(255,255,255,0.54)',
  },
  num: {color: colors.textLow, fontWeight: '600', width: 56, textAlign: 'right'},
  cover: {borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.06)'},
  names: {flex: 1},
  title: {color: colors.textHigh, fontWeight: '600'},
  by: {color: colors.textMid},
});
