// The home of a music or podcast plugin: rows of covers, in the place of
// PluginHome.

import React, {useEffect, useMemo, useRef} from 'react';
import {useWindowDimensions, View} from 'react-native';
import {Icon} from '../components/Icon';
import {Text} from '../components/Text';
import * as perf from '../core/perf';
import type {CatalogItem, ContinueWatchingItem, PluginInfo} from '../gen/media';
import {colors, px, scaledStyles} from '../theme';
import {useAudio} from './controller';
import {useAudioShelves} from './library';
import {AudioTrack, pluginAudioKind} from './track';
import {KeyPage, Message, Shelves, useShelfCursor} from './ui';

function greeting(h: number): string {
  return h >= 5 && h < 13 ? 'Buongiorno' : h >= 13 && h < 18 ? 'Buon pomeriggio' : 'Buonasera';
}

export function AudioHome({
  plugin,
  cw,
  inactive,
  onOpenNav,
  onOpenSearch,
  onOpen,
  onResume,
}: {
  plugin: PluginInfo;
  cw: ContinueWatchingItem[];
  /** A panel or a page has the remote. */
  inactive: boolean;
  onOpenNav: () => void;
  onOpenSearch: () => void;
  onOpen: (item: CatalogItem, among: CatalogItem[]) => void;
  onResume: (t: AudioTrack, from: number) => void;
}) {
  useEffect(() => perf.enterScreen('audio home'), []);
  const {width} = useWindowDimensions();
  const handlers = useRef({onOpen, onResume});
  handlers.current = {onOpen, onResume};
  const stable = useMemo(
    () => ({
      open: (i: CatalogItem, among: CatalogItem[]) => handlers.current.onOpen(i, among),
      resume: (t: AudioTrack, from: number) => handlers.current.onResume(t, from),
    }),
    [],
  );
  const {shelves, failed, retry} = useAudioShelves(plugin, cw, stable.open, stable.resume);
  const cursor = useShelfCursor(shelves);
  const now = useAudio().track;
  const empty = !shelves.length;
  return (
    <KeyPage
      covered={inactive}
      cards
      label={cursor.item?.title ?? (empty ? 'Riprova' : 'Caricamento')}
      onKey={(dir, held) => {
        if (!cursor.move(dir) && !held) {
          if (dir === 'left') {
            onOpenNav();
          } else if (dir === 'up') {
            onOpenSearch();
          }
        }
      }}
      onOk={() => (empty ? retry() : cursor.open())}>
      <View style={styles.header}>
        <Icon name={pluginAudioKind(plugin) === 'podcast' ? 'mic' : 'note'} size={px(44)} color={colors.primary} />
        <Text style={styles.hello}>{greeting(new Date().getHours())}</Text>
        <View style={styles.flex} />
        {now ? (
          <>
            <Icon name="equalizer" size={px(26)} color={colors.primary} />
            <Text style={styles.now} numberOfLines={1}>
              {[now.title, now.subtitle].filter(Boolean).join(' · ')}
            </Text>
          </>
        ) : null}
      </View>
      {empty ? (
        <Message
          button="Riprova"
          text={
            failed
              ? 'Non è stato possibile caricare la home.'
              : `Nessuna proposta da ${plugin.name} al momento. La ricerca funziona comunque.`
          }
        />
      ) : (
        <Shelves shelves={shelves} cursor={cursor} active={!inactive} width={width} />
      )}
    </KeyPage>
  );
}

const styles = scaledStyles({
  flex: {flex: 1},
  header: {flexDirection: 'row', alignItems: 'center', height: 100, marginTop: 40, paddingHorizontal: 56},
  hello: {color: colors.textHigh, fontSize: 42, fontWeight: '700', marginLeft: 18},
  now: {color: colors.textMid, fontSize: 22, marginLeft: 10, maxWidth: 520},
});
