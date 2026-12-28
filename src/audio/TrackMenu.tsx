// What can be done with a song or an episode, from the right of the screen:
// → on its row, or "Altro" in the player (pileus-player's tv_track_menu.dart).
// Held OK on a cover of the home: the same, for albums and artists too.

import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Animated, StyleSheet, View} from 'react-native';
import {Icon, IconName} from '../components/Icon';
import {EXIT_MS, useInOut, useLinger} from '../components/Motion';
import {Text} from '../components/Text';
import {myList, myListItemFrom} from '../core/myList';
import type {CatalogItem} from '../gen/media';
import {colors, px, scaledStyles} from '../theme';
import {audio} from './controller';
import {audioHistory} from './history';
import {albumOf} from './library';
import {useOkArmed} from '../core/okArmed';
import {artistItem, AudioTrack, isArtist, showItem, trackItem, trackOf} from './track';
import {Cover, KeyPage, LIKED_ID, PLAYLIST_PREFIX} from './ui';

const WIDTH = px(620);

interface Action {
  icon: IconName;
  label: string;
  run: () => void;
}

interface Head {
  cover: string;
  title: string;
  sub: string;
  podcast: boolean;
}

export interface MenuHost {
  onOpen: (item: CatalogItem) => void;
  onToast: (text: string) => void;
}

function actionsOf(t: AudioTrack, {onOpen, onToast}: MenuHost, remove?: () => void): Action[] {
  const here = audio.track?.id === t.id && audio.track.pluginId === t.pluginId;
  const out: Action[] = [];
  const add = (icon: IconName, label: string, run: () => void) => out.push({icon, label, run});
  if (remove) {
    add('close', 'Togli dalla coda', remove);
  } else if (audio.active && !here) {
    add('queue', 'Aggiungi alla coda', () =>
      onToast(audio.addToQueue([t])?.length === 0 ? 'È già in coda' : 'Aggiunto alla coda'),
    );
    add('playlist', 'Ascolta subito dopo', () => {
      audio.playNext(t);
      onToast('Parte dopo quello in ascolto');
    });
  }
  const list = myList.snapshot();
  if (list.supported) {
    const saved = list.items.some(i => i.pluginId === t.pluginId && i.mediaId === t.id);
    add(
      saved ? 'heart' : 'heartBorder',
      saved ? 'Togli dai preferiti' : t.podcast ? 'Salva l’episodio' : 'Aggiungi ai preferiti',
      () => {
        myList
          .toggle(myListItemFrom(t.pluginId, trackItem(t)))
          .then(r =>
            onToast(
              r === true
                ? 'Aggiunto ai preferiti'
                : r === false
                ? 'Tolto dai preferiti'
                : 'Non è stato possibile aggiornare i preferiti',
            ),
          );
      },
    );
  }
  if (t.podcast) {
    const heard = !!audioHistory.position(t.pluginId, t.id)?.done;
    add(heard ? 'history' : 'check', heard ? 'Segna come da ascoltare' : 'Segna come ascoltato', () =>
      audio.markListened(t, !heard),
    );
    if (t.showId) {
      add('mic', 'Vai al podcast', () => onOpen(showItem(t)));
    }
    return out;
  }
  if (t.radioId) {
    add('equalizer', 'Continua con brani simili', async () => {
      const name = `Radio di ${t.title}`;
      if (!here) {
        audio.play([t], {context: name});
      } else {
        onToast(
          (await audio.radioFromCurrent(name)) ? 'Dopo questo, brani simili' : 'Brani simili non disponibili ora',
        );
      }
    });
  }
  if (t.extra.artist_id) {
    add('person', 'Vai all’artista', () => onOpen(artistItem(t)));
  }
  if (t.extra.album_id || t.radioId) {
    add('note', 'Vai all’album', async () => {
      const album = await albumOf(t);
      if (album) {
        onOpen(album);
      } else {
        onToast('Album non disponibile per questo brano');
      }
    });
  }
  return out;
}

/** What can be done with the cover of a home: `forget` takes it out of the recent ones. */
function actionsOfItem(pluginId: string, i: CatalogItem, host: MenuHost, forget?: () => void): Action[] {
  const out: Action[] = [];
  const own = i.id === LIKED_ID || i.id.startsWith(PLAYLIST_PREFIX);
  if (!i.isDir) {
    out.push(...actionsOf(trackOf(pluginId, i), host));
  } else if (!own && i.extra?.kind !== 'genre') {
    const list = myList.snapshot();
    if (list.supported) {
      const saved = list.items.some(x => x.pluginId === pluginId && x.mediaId === i.id);
      const follow = isArtist(i) || i.mediaType === 'podcast';
      out.push({
        icon: saved ? 'heart' : 'heartBorder',
        label: follow
          ? saved
            ? 'Smetti di seguire'
            : 'Segui'
          : saved
          ? 'Togli dalla libreria'
          : 'Aggiungi alla libreria',
        run: () => {
          myList.toggle(myListItemFrom(pluginId, i)).then(r => {
            if (r !== true && r !== false) {
              host.onToast('Non è stato possibile aggiornare la libreria');
            }
          });
        },
      });
    }
  }
  if (forget && i.id !== LIKED_ID) {
    out.push({icon: 'close', label: 'Rimuovi dagli ascoltati di recente', run: forget});
  }
  return out;
}

const headOf = (t: AudioTrack): Head => ({cover: t.cover, title: t.title, sub: t.subtitle, podcast: t.podcast});

/** `open` it, draw `node` after the page, and cover the page while `isOpen`. */
export function useTrackMenu(host: MenuHost): {
  /** `held`: with OK still down. */
  open: (t: AudioTrack, remove?: () => void, held?: boolean) => void;
  /** null: there is nothing to do with it, no menu. */
  forItem: (pluginId: string, i: CatalogItem, forget?: () => void) => ((held?: boolean) => void) | null;
  isOpen: boolean;
  node: React.ReactNode;
} {
  const [menu, setMenu] = useState<{head: Head; actions: Action[]; held: boolean; n: number} | null>(null);
  const last = useRef(menu);
  if (menu) {
    last.current = menu;
  }
  const isOpen = !!menu;
  const held = useLinger(isOpen, 'dialogs');
  const shown = last.current;
  const show = (head: Head, actions: Action[], byHold = false) =>
    setMenu({head, actions, held: byHold, n: (last.current?.n ?? 0) + 1});
  return {
    open: (t, remove, byHold) => {
      const actions = actionsOf(t, host, remove);
      if (actions.length) {
        show(headOf(t), actions, byHold);
      }
    },
    forItem: (pluginId, i, forget) => {
      const actions = actionsOfItem(pluginId, i, host, forget);
      if (!actions.length) {
        return null;
      }
      const head = i.isDir
        ? {cover: i.posterUrl, title: i.title, sub: i.extra?.plot ?? '', podcast: i.mediaType === 'podcast'}
        : headOf(trackOf(pluginId, i));
      return byHold => show(head, actions, byHold);
    },
    isOpen,
    node:
      held && shown ? (
        <TrackMenu
          key={shown.n}
          head={shown.head}
          held={shown.held}
          actions={shown.actions}
          leaving={!isOpen}
          onClose={() => setMenu(null)}
        />
      ) : null,
  };
}

function TrackMenu({
  head,
  held,
  actions,
  leaving,
  onClose,
}: {
  head: Head;
  held: boolean;
  actions: Action[];
  leaving: boolean;
  onClose: () => void;
}) {
  const [at, setAt] = useState(0);
  const armed = useOkArmed(held);
  const v = useInOut(leaving, 'dialogs', undefined, EXIT_MS);
  const slide = useMemo(() => v.interpolate({inputRange: [0, 1], outputRange: [WIDTH, 0]}), [v]);
  const closing = useRef(leaving);
  closing.current = leaving;
  // The page under it takes the focus back on close: once is enough.
  const close = (run?: () => void) => {
    if (!closing.current) {
      closing.current = true;
      onClose();
      run?.();
    }
  };
  useEffect(() => {
    setAt(a => Math.min(a, actions.length - 1));
  }, [actions]);
  return (
    <KeyPage
      covered={leaving}
      label={actions[at]?.label ?? ''}
      onBack={() => close()}
      onOk={() => armed() && close(actions[at]?.run)}
      onKey={(dir, isHeld) => {
        if (dir === 'left') {
          if (!isHeld) {
            close();
          }
        } else if (dir !== 'right') {
          setAt(a => Math.max(0, Math.min(actions.length - 1, a + (dir === 'down' ? 1 : -1))));
        }
      }}>
      <Animated.View collapsable={false} style={[StyleSheet.absoluteFill, styles.scrim, {opacity: v}]} />
      <Animated.View collapsable={false} style={[styles.panel, {transform: [{translateX: slide}]}]}>
        <View style={styles.head}>
          <Cover uri={head.cover} size={px(96)} radius={px(8)} icon={head.podcast ? 'mic' : 'note'} />
          <View style={styles.words}>
            <Text style={styles.title} numberOfLines={2}>
              {head.title}
            </Text>
            <Text style={styles.sub} numberOfLines={1}>
              {head.sub}
            </Text>
          </View>
        </View>
        {actions.map((a, i) => (
          <View key={a.label} style={[styles.row, i === at && styles.rowOn]}>
            <Icon name={a.icon} size={px(32)} color={i === at ? colors.bg : colors.textMid} />
            <Text style={[styles.label, i === at && styles.labelOn]} numberOfLines={1}>
              {a.label}
            </Text>
          </View>
        ))}
      </Animated.View>
    </KeyPage>
  );
}

const styles = scaledStyles({
  scrim: {backgroundColor: 'rgba(0,0,0,0.55)'},
  panel: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    width: 620,
    paddingTop: 64,
    paddingHorizontal: 30,
    backgroundColor: colors.surface,
  },
  head: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, marginBottom: 28},
  words: {flex: 1, marginLeft: 20},
  title: {color: colors.textHigh, fontSize: 27, fontWeight: '700'},
  sub: {color: colors.textMid, fontSize: 22, marginTop: 2},
  row: {flexDirection: 'row', alignItems: 'center', height: 68, paddingHorizontal: 22, borderRadius: 12},
  rowOn: {backgroundColor: colors.textHigh},
  label: {flex: 1, color: colors.textHigh, fontSize: 26, fontWeight: '600', marginLeft: 20},
  labelOn: {color: colors.bg},
});
