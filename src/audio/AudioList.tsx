// An album, a playlist, a podcast, an artist, a genre, the liked songs or a
// playlist of the profile's own (pileus-player's TvAudioList).

import React, {useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {useWindowDimensions, View} from 'react-native';
import {Spinner} from '../components/Spinner';
import {Text} from '../components/Text';
import {mycelium} from '../core/api';
import {myList, myListItemFrom, useMyList} from '../core/myList';
import * as perf from '../core/perf';
import {CatalogItem} from '../gen/media';
import {errorText} from '../state/auth';
import {colors, px, scaledStyles} from '../theme';
import {audio} from './controller';
import {audioHistory} from './history';
import {likedSongs} from './library';
import {useTrackMenu} from './TrackMenu';
import {AudioTrack, fmtLength, isArtist, tracksOf} from './track';
import {
  Backdrop,
  ButtonBar,
  Dir,
  ItemCover,
  KeyPage,
  LIKED_ID,
  Message,
  PageButton,
  PLAYLIST_PREFIX,
  Shelf,
  Shelves,
  spoken,
  TrackList,
  useShelfCursor,
} from './ui';

/** One long row (a genre's playlists) is cut into several of these. */
const GENRE_ROW = 7;

export interface PlayOptions {
  index?: number;
  shuffle?: boolean;
  /** The list it is played from. */
  source?: CatalogItem;
}

export function AudioList({
  pluginId,
  item: opened,
  covered,
  onBack,
  onOpen,
  onPlay,
  onToast,
}: {
  pluginId: string;
  item: CatalogItem;
  covered: boolean;
  onBack: () => void;
  onOpen: (item: CatalogItem) => void;
  onPlay: (tracks: AudioTrack[], o: PlayOptions) => void;
  onToast: (text: string) => void;
}) {
  useEffect(() => perf.enterScreen('audio list'), []);
  const {width, height} = useWindowDimensions();
  const {items: saved, supported} = useMyList();
  const [items, setItems] = useState<CatalogItem[] | null>(null);
  const [about, setAbout] = useState<CatalogItem | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  // A long podcast or playlist comes a page at a time: the last one read, and
  // whether others follow.
  const [page, setPage] = useState({n: 1, more: false});
  const asking = useRef(false);
  const menu = useTrackMenu({onOpen, onToast});
  // An episode marked as listened to is drawn so at once.
  useSyncExternalStore(audioHistory.subscribe, audioHistory.version);
  const liked = opened.id === LIKED_ID;
  const own = opened.id.startsWith(PLAYLIST_PREFIX);

  useEffect(() => {
    let alive = true;
    setError('');
    const load = async () => {
      if (liked) {
        return likedSongs(pluginId, myList.snapshot().items);
      }
      if (own) {
        return (await mycelium.getPlaylist(opened.id.slice(PLAYLIST_PREFIX.length))).items;
      }
      // The picture and what it's about, for a page opened by id alone.
      mycelium.getDetails(pluginId, opened.id).then(
        d => alive && setAbout(d.item ?? null),
        () => {},
      );
      const r = await mycelium.browse(pluginId, opened.id);
      if (alive) {
        asking.current = false;
        setPage({n: 1, more: r.hasMore});
      }
      return r.items;
    };
    load().then(
      l => alive && setItems(l),
      e => alive && setError(errorText(e)),
    );
    return () => {
      alive = false;
    };
  }, [pluginId, opened.id, liked, own, attempt]);

  const nextPage = async () => {
    if (!page.more || asking.current) {
      return;
    }
    asking.current = true;
    try {
      const r = await mycelium.browse(pluginId, opened.id, '', page.n + 1);
      const had = new Set((items ?? []).map(i => i.id));
      const added = r.items.filter(i => !had.has(i.id));
      setItems([...(items ?? []), ...added]);
      // Nothing new: a plugin that doesn't page gives the same answer again.
      setPage({n: page.n + 1, more: r.hasMore && added.length > 0});
    } catch {
      // Asked again at the next step down.
    } finally {
      asking.current = false;
    }
  };

  const item = useMemo(
    () =>
      CatalogItem.fromPartial({
        ...opened,
        title: opened.title || about?.title || '',
        posterUrl: opened.posterUrl || about?.posterUrl || items?.find(i => !i.isDir)?.posterUrl || '',
        extra: {...about?.extra, ...opened.extra},
      }),
    [opened, about, items],
  );
  const tracks = useMemo(() => tracksOf(pluginId, items ?? [], item), [pluginId, items, item]);
  const podcast = !!tracks[0]?.podcast;
  // An artist (songs, albums, similar ones) or a genre: rows of covers.
  const asRows = isArtist(item) || !tracks.length;

  const shelves = useMemo(() => {
    const out: Shelf[] = [];
    if (!asRows || !items) {
      return out;
    }
    const open = (i: CatalogItem) =>
      i.isDir
        ? onOpen(i)
        : onPlay(tracks, {
            index: Math.max(
              0,
              tracks.findIndex(t => t.id === i.id),
            ),
            source: item,
          });
    if (tracks.length) {
      out.push({id: '#songs', title: 'Brani popolari', items: items.filter(i => !i.isDir), onOpen: open});
    }
    const sections = new Map<string, CatalogItem[]>();
    for (const i of items.filter(x => x.isDir)) {
      const s = i.extra?.section ?? '';
      sections.set(s, [...(sections.get(s) ?? []), i]);
    }
    sections.forEach((list, name) => {
      if (name || list.length <= GENRE_ROW + 1) {
        out.push({id: name || '#other', title: name || 'Playlist e album', items: list, onOpen: open});
        return;
      }
      for (let at = 0; at < list.length; at += GENRE_ROW) {
        const title = at ? '' : 'Playlist e album';
        out.push({id: `#${at}`, title, items: list.slice(at, at + GENRE_ROW), onOpen: open});
      }
    });
    return out;
  }, [asRows, items, tracks, item, onOpen, onPlay]);
  const cursor = useShelfCursor(shelves);

  const isSaved = saved.some(i => i.pluginId === pluginId && i.mediaId === item.id);
  const follow = podcast || isArtist(item);
  const buttons: PageButton[] = !tracks.length
    ? []
    : [
        {
          id: 'play',
          icon: 'play',
          label: podcast ? 'Ultimo episodio' : 'Riproduci',
          onPress: () => onPlay(podcast ? [tracks[0]] : tracks, {source: item}),
        },
      ];
  if (tracks.length > 1 && !podcast) {
    buttons.push({
      id: 'shuffle',
      icon: 'shuffle',
      label: 'Casuale',
      onPress: () => onPlay(tracks, {index: Math.floor(Math.random() * tracks.length), shuffle: true, source: item}),
    });
  }
  if (tracks.length && !liked && !own && supported) {
    buttons.push({
      id: 'save',
      icon: isSaved ? 'heart' : 'heartBorder',
      lit: isSaved,
      label: follow ? (isSaved ? 'Segui già' : 'Segui') : isSaved ? 'Salvato' : 'Salva',
      onPress: () => {
        myList.toggle(myListItemFrom(pluginId, item));
      },
    });
  }

  // The cursor: the buttons, or what they are for.
  const [zone, setZone] = useState<'buttons' | 'content'>('buttons');
  const [button, setButton] = useState(0);
  const [at, setAt] = useState(0);
  const inButtons = zone === 'buttons' && buttons.length > 0;
  // The song playing is where the list opens; the pages that follow leave the
  // cursor alone.
  const placed = useRef('');
  useEffect(() => {
    if (!tracks.length || placed.current === opened.id) {
      return;
    }
    placed.current = opened.id;
    const i = tracks.findIndex(t => t.id === audio.track?.id);
    setAt(Math.max(0, i));
  }, [tracks, opened.id]);

  const empty = !!items && !items.length;
  // Null where there is nothing to do: no menu, and a slow OK still opens.
  const onCover = asRows ? cursor.item : undefined;
  const openMenu: ((held?: boolean) => void) | null =
    inButtons || error || !items
      ? null
      : onCover
      ? menu.forItem(pluginId, onCover)
      : !asRows && tracks[at]
      ? held => menu.open(tracks[at], undefined, held)
      : null;
  const onKey = (dir: Dir, held: boolean) => {
    if (!items || empty || error) {
      return;
    }
    if (inButtons) {
      if (dir === 'right' && button < buttons.length - 1) {
        setButton(button + 1);
      } else if (dir === 'left' && button > 0) {
        setButton(button - 1);
      } else if (!asRows && buttons.length > 2 && dir === 'down') {
        // Beside the songs the third button wraps under the first two.
        setButton(buttons.length - 1);
      } else if (!asRows && buttons.length > 2 && dir === 'up') {
        setButton(b => (b === buttons.length - 1 ? 0 : b));
      } else if (dir === (asRows ? 'down' : 'right')) {
        setZone('content');
      }
    } else if (asRows) {
      if (!cursor.move(dir) && dir === 'up' && buttons.length) {
        setZone('buttons');
      }
    } else if (dir === 'left') {
      setZone('buttons');
      setButton(0);
    } else if (dir === 'right') {
      if (!held) {
        openMenu?.();
      }
    } else {
      setAt(a => Math.max(0, Math.min(tracks.length - 1, a + (dir === 'down' ? 1 : -1))));
      if (dir === 'down' && at >= tracks.length - 10) {
        nextPage();
      }
    }
  };
  const onOk = () => {
    if (error) {
      setAttempt(n => n + 1);
    } else if (empty) {
      onBack();
    } else if (inButtons) {
      buttons[button]?.onPress();
    } else if (asRows) {
      cursor.open();
    } else if (tracks[at]) {
      onPlay(podcast ? [tracks[at]] : tracks, {index: podcast ? 0 : at, source: item});
    }
  };
  const label = inButtons
    ? buttons[button]?.label
    : asRows
    ? cursor.shelf && cursor.item && spoken(cursor.shelf, cursor.item)
    : tracks[at]?.title;
  const total = tracks.reduce((n, t) => n + t.duration, 0);
  const bar = <ButtonBar buttons={buttons} at={inButtons && !covered ? button : -1} />;

  return (
    <>
      <KeyPage
        covered={covered || menu.isOpen}
        cards={asRows}
        label={label ?? item.title}
        onKey={onKey}
        onOk={onOk}
        onMenu={() => openMenu?.()}
        onHold={openMenu ? () => openMenu(true) : undefined}
        onBack={onBack}>
        <Backdrop uri={item.posterUrl} />
        {error ? (
          <Message text={error} button="Riprova" />
        ) : !items ? (
          <View style={styles.center}>
            <Spinner size="large" />
          </View>
        ) : empty ? (
          <Message
            text={liked ? 'I brani a cui metti il cuore finiscono qui.' : 'Qui non c’è ancora niente.'}
            button="Indietro"
          />
        ) : asRows ? (
          <>
            <View style={styles.top}>
              {isArtist(item) ? <ItemCover item={item} size={px(150)} /> : null}
              <View style={[styles.topText, isArtist(item) && styles.besideCover]}>
                <Text style={styles.name} numberOfLines={1}>
                  {item.title}
                </Text>
                {bar}
              </View>
            </View>
            <Shelves shelves={shelves} cursor={cursor} active={!inButtons && !covered} width={width} />
          </>
        ) : (
          <View style={styles.columns}>
            <View style={styles.side}>
              <ItemCover item={item} size={px(380)} radius={px(16)} />
              <Text style={styles.title} numberOfLines={2}>
                {item.title}
              </Text>
              <Text style={styles.facts}>
                {podcast
                  ? `${tracks.length}${page.more ? '+' : ''} episodi`
                  : page.more
                  ? `${tracks.length}+ brani`
                  : [tracks.length === 1 ? '1 brano' : `${tracks.length} brani`, fmtLength(total)]
                      .filter(Boolean)
                      .join(' · ')}
              </Text>
              {bar}
              {podcast && item.extra.plot ? (
                <Text style={styles.plot} numberOfLines={8}>
                  {item.extra.plot}
                </Text>
              ) : null}
            </View>
            <View style={styles.list}>
              <TrackList tracks={tracks} at={at} active={!inButtons && !covered} height={height - px(112)} />
            </View>
          </View>
        )}
      </KeyPage>
      {menu.node}
    </>
  );
}

const styles = scaledStyles({
  center: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  top: {flexDirection: 'row', alignItems: 'center', paddingTop: 44, paddingHorizontal: 56, paddingBottom: 14},
  topText: {flex: 1},
  besideCover: {marginLeft: 30},
  name: {color: colors.textHigh, fontSize: 54, fontWeight: '700', marginBottom: 12},
  columns: {flex: 1, flexDirection: 'row', paddingTop: 56},
  side: {width: 640, paddingLeft: 56, paddingRight: 30},
  title: {color: colors.textHigh, fontSize: 40, fontWeight: '700', marginTop: 26},
  facts: {color: colors.textMid, fontSize: 23, marginTop: 8, marginBottom: 22},
  plot: {color: colors.textMid, fontSize: 21, lineHeight: 30, marginTop: 14},
  list: {flex: 1, paddingRight: 56},
});
