// Folder contents (browse_screen.dart): Browse(parent) shown as a numbered
// episode list when the children look like episodes, else as a poster grid.
// Folders open another browse page, anime episodes their episode page, live
// items the live popup, anything else plays right away (the item id is the
// stream id, as in pileus-player). Every page of it, so a folder the plugin
// paginates is complete and its last child is reachable.
// The focused position is remembered per folder, so coming back from a
// page on top lands where you were.

import React, {forwardRef, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {FlatList, Pressable, View} from 'react-native';
import {FocusTint} from '../components/Motion';
import {Text} from '../components/Text';
import {FocusButton} from '../components/FocusButton';
import {Icon} from '../components/Icon';
import {browseAll} from '../core/browseAll';
import {ShortCache} from '../core/shortCache';
import {episodeKindLabel} from '../core/episodeKind';
import {AudioFolder} from '../audio/AudioFolder';
import {isAudioPlugin, isAudioType} from '../core/covers';
import {focusSoon} from '../core/focus';
import {CatalogItem} from '../gen/media';
import type {HomeLayout} from '../home/layout';
import {PosterGrid} from '../home/PosterGrid';
import {catalogCard, CardModel, OpenTarget} from '../home/model';
import type {EpisodeNav} from '../player/episodes';
import {emptyRequest, PlayRequest} from '../player/session';
import {errorText} from '../state/auth';
import {colors, px, scaledStyles} from '../theme';
import {BackButton} from './common';
import {isAnimeItem, isEpisodeList} from './format';
import {Spinner} from '../components/Spinner';

const H_PAD = 48 / 1920;
const V_PAD = 28 / 1080;
const TILE_H = 72 / 1080;

const lastFocus = new Map<string, number>();
// Folders already read, for the page remounted by Back (core/shortCache.ts).
const FOLDERS_REMEMBERED = 24;
const folderCache = new ShortCache<CatalogItem[]>(FOLDERS_REMEMBERED);

function genresOf(i: CatalogItem): string[] {
  return (i.extra?.genres ?? '')
    .split(',')
    .map(g => g.trim())
    .filter(Boolean);
}

const EpisodeTile = forwardRef<
  View,
  {item: CatalogItem; height: number; preferred: boolean; onFocus: () => void; onPress: () => void}
>(function EpisodeTile({item, height, preferred, onFocus, onPress}, ref) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      ref={ref}
      hasTVPreferredFocus={preferred}
      accessibilityLabel={item.title}
      onFocus={() => {
        setFocused(true);
        onFocus();
      }}
      onBlur={() => {
        setFocused(false);
      }}
      onPress={onPress}
      style={[
        styles.tile,
        {
          height: height - Math.round(height * 0.07),
          marginBottom: Math.round(height * 0.07),
          paddingHorizontal: height * 0.26,
        },
      ]}>
      <FocusTint on={focused} inset={px(2)} style={styles.tileOn} />
      <Text style={[styles.tileNum, {width: height * 0.8, fontSize: height * 0.36}, focused && styles.textOn]}>
        {item.episodeNumber > 0 ? item.episodeNumber : '—'}
      </Text>
      <Text
        style={[styles.tileTitle, {fontSize: height * 0.24, marginLeft: height * 0.2}, focused && styles.textOn]}
        numberOfLines={1}>
        {item.title}
      </Text>
      <Icon name="chevronRight" size={height * 0.38} color={focused ? '#fff' : 'rgba(255,255,255,0.24)'} />
    </Pressable>
  );
});

export function BrowseScreen({
  pluginId,
  parentId,
  title,
  L,
  onBack,
  onOpen,
  onPlay,
  refocus = 0,
}: {
  /** Bumped when something on top (the player) closes: focus comes back. */
  refocus?: number;
  pluginId: string;
  parentId: string;
  title: string;
  L: HomeLayout;
  onBack: () => void;
  /** Another page on top: a folder, an episode page or a live popup. */
  /** `among`: the songs it plays with, for something to listen to. */
  onOpen: (card: CardModel, among?: CatalogItem[]) => void;
  onPlay: (req: PlayRequest) => void;
}) {
  const {W, H} = L;
  const [items, setItems] = useState<CatalogItem[] | null>(null);
  const [error, setError] = useState('');
  const epList = useRef<FlatList<CatalogItem>>(null);
  const scrollList = (offset: number, animated: boolean) =>
    epList.current?.scrollToOffset({offset: Math.max(0, offset), animated});
  const key = `${pluginId}:${parentId}`;
  const startAt = useRef(lastFocus.get(key) ?? 0).current;
  // Items by index, to put focus back explicitly: hasTVPreferredFocus
  // alone loses the race against the native engine on a remount.
  const itemRefs = useRef(new Map<number, View>());
  const setItemRef = (i: number) => (v: View | null) => {
    if (v) {
      itemRefs.current.set(i, v);
    } else {
      itemRefs.current.delete(i);
    }
  };

  const load = useCallback(async () => {
    setError('');
    const known = folderCache.get(pluginId, parentId);
    if (known) {
      // Read before: no Browse walk to page through, and nothing to wait for.
      setItems(known);
      return;
    }
    setItems(null);
    try {
      const r = await browseAll(pluginId, parentId);
      // Episodes first, items as fallback: mycelium routes media tagged as an
      // episode into `episodes` and leaves `items` empty — the flat folder of
      // an anime with no declared seasons.
      const next = r.items.length
        ? r.items
        : r.episodes.map(e =>
            CatalogItem.fromPartial({
              id: e.id,
              title: e.title,
              mediaType: 'episode',
              posterUrl: e.thumbnailUrl,
              isDir: false,
              rating: e.vote,
              showId: e.showId,
              parentId: e.parentId,
              seasonNumber: e.seasonNumber,
              episodeNumber: e.episodeNumber,
              extra: e.extra,
            }),
          );
      // A folder cut by a failed page is read again next time.
      if (!r.hasMore) {
        folderCache.set(pluginId, parentId, next);
      }
      setItems(next);
    } catch (e) {
      setError(errorText(e));
    }
  }, [pluginId, parentId]);

  useEffect(() => {
    load();
  }, [load]);

  const hPad = W * H_PAD;
  const vPad = H * V_PAD;
  const audio = !!items?.length && (isAudioPlugin(pluginId) || isAudioType(items[0].mediaType));
  const episodes = !!items && !audio && isEpisodeList(items);

  const open = (item: CatalogItem, index: number) => {
    lastFocus.set(key, index);
    const card = catalogCard(pluginId, item, 'poster');
    if (item.isDir) {
      onOpen({...card, open: {...card.open, view: 'browse'}});
    } else if (episodes && isAnimeItem(item)) {
      // The folder is the season: previous/next and batch downloads walk it.
      const nav: EpisodeNav = {
        episodes: (items ?? []).map(i => ({
          id: i.id,
          title: i.title,
          thumb: i.posterUrl,
          episodeNumber: i.episodeNumber,
          seasonNumber: i.seasonNumber,
          kind: episodeKindLabel(i.extra?.filler),
        })),
        index,
        seasonIds: [],
        seasonIndex: 0,
        seriesPoster: '',
      };
      onOpen({...card, open: {...card.open, view: 'episode', showTitle: title, nav}});
    } else if (item.mediaType === 'live') {
      onOpen(card);
    } else {
      onPlay(
        emptyRequest({
          pluginId,
          streamId: item.id,
          title: item.title,
          showTitle: episodes ? title : '',
          poster: item.posterUrl,
          plot: item.extra?.plot ?? '',
          genres: genresOf(item),
          rating: item.rating,
          year: item.year,
          seasonNumber: item.seasonNumber,
          episodeNumber: item.episodeNumber,
        }),
      );
    }
  };

  const tileH = Math.round(H * TILE_H);
  const stride = tileH;
  // Built once per folder: a new array here hands PosterGrid a new `cards`, and
  // with it a new `rows` and a new body for every memoized row — the whole grid
  // back to work (catalogCard for each item, posterSrc for each card mounted)
  // on a re-render of the page behind the player, where nothing changed.
  const gridCards = useMemo(
    () => (items && !audio && !isEpisodeList(items) ? items.map(it => catalogCard(pluginId, it, 'poster')) : []),
    [items, pluginId, audio],
  );

  // Keep the focused line about a third of the way down.
  const listH = H - vPad - H * 0.06 - H * 0.014;
  const scrollTo = (line: number) => scrollList(line * stride - listH * 0.3, true);

  // Initial position: the remembered line is scrolled in before it focuses
  // (the grid does it itself).
  const initialLine = startAt;
  useEffect(() => {
    if (items?.length && episodes && initialLine > 0) {
      scrollList(initialLine * stride - listH * 0.3, false);
    }
    // Once, when the items arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  // Once the items are there, and again whenever the player on top closes:
  // the remembered item.
  const loaded = !!items?.length;
  useEffect(() => {
    if (loaded && episodes) {
      return focusSoon(() => itemRefs.current.get(lastFocus.get(key) ?? 0) ?? itemRefs.current.get(0));
    }
  }, [loaded, episodes, refocus, key]);

  const retryRef = useRef<View>(null);
  useEffect(() => (error ? focusSoon(() => retryRef.current) : undefined), [error]);

  let body: React.ReactNode;
  if (error) {
    body = (
      <View style={styles.center}>
        <Text style={styles.title}>Impossibile caricare il contenuto.</Text>
        <Text style={styles.message}>{error}</Text>
        <View style={styles.actions}>
          <FocusButton ref={retryRef} label="Riprova" primary onPress={load} />
          <FocusButton label="Indietro" onPress={onBack} />
        </View>
      </View>
    );
  } else if (!items) {
    body = <Spinner size="large" style={styles.spinner} />;
  } else if (!items.length) {
    body = (
      <View style={styles.center}>
        <Text style={styles.title}>Niente da mostrare</Text>
        <Text style={styles.message}>Questa sezione è vuota.</Text>
        <View style={styles.actions}>
          <FocusButton label="Indietro" onPress={onBack} hasTVPreferredFocus />
        </View>
      </View>
    );
  } else if (audio) {
    body = (
      <AudioFolder
        pluginId={pluginId}
        items={items}
        L={L}
        height={H - vPad - px(64) - H * 0.014}
        refocus={refocus}
        startAt={startAt}
        onFocusItem={i => lastFocus.set(key, i)}
        onOpen={onOpen}
      />
    );
  } else if (episodes) {
    body = (
      <FlatList
        ref={epList}
        data={items}
        keyExtractor={i => i.id}
        getItemLayout={(_, index) => ({length: stride, offset: stride * index, index})}
        scrollEnabled={false}
        // A screenful of rows starting where the remembered one is: mounting
        // startAt + 8 from the top put 200 focusable tiles on the first frame
        // of a folder reopened deep in (getItemLayout is already there).
        initialNumToRender={12}
        initialScrollIndex={startAt > 0 ? Math.min(startAt, items.length - 1) : undefined}
        contentContainerStyle={[styles.epContent, {paddingHorizontal: hPad}]}
        maxToRenderPerBatch={8}
        updateCellsBatchingPeriod={50}
        windowSize={5}
        renderItem={({item, index}) => (
          <EpisodeTile
            ref={setItemRef(index)}
            item={item}
            height={tileH}
            preferred={index === startAt}
            onFocus={() => {
              lastFocus.set(key, index);
              scrollTo(index);
            }}
            onPress={() => open(item, index)}
          />
        )}
      />
    );
  } else {
    body = (
      <PosterGrid
        cards={gridCards}
        W={W}
        H={H}
        hPad={hPad}
        listH={listH}
        startAt={startAt}
        focus={{index: lastFocus.get(key) ?? 0, token: refocus + 1}}
        onFocusItem={i => lastFocus.set(key, i)}
        onPressItem={i => items[i] && open(items[i], i)}
      />
    );
  }

  return (
    <View style={styles.root}>
      <View style={[styles.header, {paddingHorizontal: hPad, paddingTop: vPad, marginBottom: H * 0.014}]}>
        <BackButton s={H / 1080} onPress={onBack} />
        {title ? (
          <Text style={[styles.heading, {fontSize: H * 0.026, marginLeft: W * 0.01}]} numberOfLines={1}>
            {title}
          </Text>
        ) : null}
      </View>
      <View style={styles.flex}>{body}</View>
    </View>
  );
}

/** What a browse page needs on the details stack. */
export function browseTarget(pluginId: string, mediaId: string, title: string): OpenTarget {
  return {pluginId, mediaId, mediaType: '', isDir: true, title, view: 'browse'};
}

const styles = scaledStyles({
  root: {flex: 1, backgroundColor: '#000'},
  flex: {flex: 1},
  header: {flexDirection: 'row', alignItems: 'center'},
  heading: {flex: 1, color: '#fff', fontWeight: '700'},
  spinner: {marginTop: 120},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 64},
  title: {color: colors.textHigh, fontSize: 36, fontWeight: '700', textAlign: 'center'},
  message: {color: colors.textMid, fontSize: 24, marginTop: 16, textAlign: 'center'},
  actions: {flexDirection: 'row', gap: 24, marginTop: 40},
  epContent: {paddingBottom: 32},
  tile: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  tileOn: {
    borderRadius: 16,
    borderWidth: 2,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderColor: 'rgba(255,255,255,0.54)',
  },
  tileNum: {color: 'rgba(255,255,255,0.38)', fontWeight: '700'},
  tileTitle: {flex: 1, color: 'rgba(255,255,255,0.7)', fontWeight: '600'},
  textOn: {color: '#fff'},
});
