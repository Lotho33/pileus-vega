// One page of the details stack (details_screen.dart's _DetailsContent):
// loads GetDetails and picks the layout by media kind:
// - live: the live popup (a live folder browses);
// - anime film (AniList/MAL ids, not a folder): MovieLayout in anime mode;
// - folder with seasons: SeriesLayout; folder without: its contents
//   (BrowseScreen), like Flutter's pushReplacement to /browse;
// - anything else: MovieLayout.
// Targets marked view 'browse' / 'episode' skip GetDetails and show the
// folder or the episode page directly. Related titles open a quick-look
// popup first ("Vai ai dettagli" pushes the page). Playing goes through
// onPlay to the PlayerScreen.

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {FadeAway, Presence} from '../components/Motion';
import {motionOn} from '../core/motion';
import {Text} from '../components/Text';
import {TVFocusGuideView, useKeplerBackHandler} from '@amazon-devices/react-native-kepler';
import {FocusButton} from '../components/FocusButton';
import {mycelium} from '../core/api';
import * as perf from '../core/perf';
import {focusSoon} from '../core/focus';
import type {CatalogItem, ContinueWatchingItem, DetailsResponse} from '../gen/media';
import {useHomeLayout} from '../home/layout';
import type {CardModel, OpenTarget} from '../home/model';
import {emptyRequest, PlayRequest} from '../player/session';
import {errorText} from '../state/auth';
import {colors, scaledStyles} from '../theme';
import {BrowseScreen} from './BrowseScreen';
import {EpisodeScreen} from './EpisodeScreen';
import {DetailsLoading, DetailsReveal, RevealOnMount} from './Reveal';
import {isAnimeItem} from './format';
import {MediaInfoPopup} from './MediaInfoPopup';
import {LivePopup} from './LivePopup';
import {MovieLayout} from './MovieLayout';
import {SeriesLayout} from './SeriesLayout';

// Focus goes back to the related card once the popup's focus trap is gone.
const REFOCUS_AFTER_HIDE_MS = 50;
// The page fading away on Back.
const LEAVE_MS = 180;

export function DetailsScreen({
  target,
  cw,
  onBack,
  onOpen,
  onPlay,
  refocus = 0,
  covered = false,
  canDownload = false,
  onToast = () => {},
}: {
  target: OpenTarget;
  /** Bumped when something on top (the player) closes: focus comes back. */
  refocus?: number;
  /** The player is open on top: focus that strays here is ignored. */
  covered?: boolean;
  /** The plugin supports server-side downloads ("download" capability). */
  canDownload?: boolean;
  /** A short confirmation (La mia lista, trailer) in the app's toast. */
  onToast?: (text: string) => void;
  cw: ContinueWatchingItem[];
  onBack: () => void;
  onPlay: (req: PlayRequest) => void;
  /** Open another item (related titles, folder children) on top of this page. */
  onOpen: (card: CardModel, among?: CatalogItem[]) => void;
}) {
  useEffect(() => perf.enterScreen('details'), []);
  const L = useHomeLayout();
  const keplerBack = useKeplerBackHandler();
  const direct = target.view === 'browse' || target.view === 'episode';
  // Usually here already: the home fetched it while the card had focus.
  const [res, setRes] = useState<DetailsResponse | null>(() =>
    direct ? null : mycelium.cachedDetails(target.pluginId, target.mediaId),
  );
  const [error, setError] = useState('');
  const [peek, setPeek] = useState<CardModel | null>(null);
  const [relatedRefocus, setRelatedRefocus] = useState(0);
  const retryRef = useRef<View>(null);

  const load = useCallback(async () => {
    setError('');
    const ready = mycelium.cachedDetails(target.pluginId, target.mediaId);
    if (ready) {
      setRes(ready);
      return;
    }
    setRes(null);
    try {
      setRes(await mycelium.getDetails(target.pluginId, target.mediaId));
    } catch (e) {
      setError(errorText(e));
      focusSoon(() => retryRef.current);
    }
  }, [target.pluginId, target.mediaId]);

  useEffect(() => {
    if (!direct) {
      load();
    }
  }, [load, direct]);

  // Registered once: popups inside the layouts add newer listeners that
  // take Back first while they're open.
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  // Leaving fades the page away over what's under it (it faded in the same
  // way), then closes it; a second Back meanwhile changes nothing.
  const [leaving, setLeaving] = useState(false);
  const leavingRef = useRef(false);
  const back = useCallback(() => {
    if (leavingRef.current) {
      return;
    }
    if (!motionOn('detailsReveal')) {
      onBackRef.current();
      return;
    }
    leavingRef.current = true;
    setLeaving(true);
  }, []);
  useEffect(() => {
    const sub = keplerBack.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  }, [keplerBack, back]);

  const closePeek = useCallback(() => {
    setPeek(null);
    setTimeout(() => setRelatedRefocus(t => t + 1), REFOCUS_AFTER_HIDE_MS);
  }, []);

  const layoutCovered = covered || !!peek;
  const browse = (title: string) => (
    <BrowseScreen
      pluginId={target.pluginId}
      parentId={target.mediaId}
      title={title}
      L={L}
      onBack={back}
      onOpen={onOpen}
      onPlay={onPlay}
      refocus={refocus}
    />
  );

  let body: React.ReactNode;
  if (target.view === 'browse') {
    body = browse(target.title);
  } else if (target.view === 'episode') {
    body = (
      <EpisodeScreen
        pluginId={target.pluginId}
        mediaId={target.mediaId}
        showTitle={target.showTitle ?? ''}
        nav={target.nav}
        sourceLabel={target.sourceLabel}
        L={L}
        cw={cw}
        refocus={refocus}
        canDownload={canDownload}
        covered={layoutCovered}
        onBack={back}
        onPlay={onPlay}
      />
    );
  } else if (error) {
    body = (
      <View style={styles.center}>
        <Text style={styles.title}>Impossibile caricare il contenuto</Text>
        <Text style={styles.message}>{error}</Text>
        <View style={styles.actions}>
          <FocusButton ref={retryRef} label="Riprova" primary onPress={load} hasTVPreferredFocus />
          <FocusButton label="Indietro" onPress={back} />
        </View>
      </View>
    );
  } else if (!res?.item) {
    body = <DetailsLoading />;
  } else {
    const item = res.item;
    const seasons = res.series?.seasons ?? [];
    const common = {pluginId: target.pluginId, item, L, refocus, onBack: back, onPlay};
    const layout = {
      ...common,
      cw,
      covered: layoutCovered,
      canDownload,
      onOpenRelated: setPeek,
      relatedRefocus,
      details: res,
      onToast,
    };
    if (item.mediaType === 'live') {
      body = item.isDir ? (
        browse(item.title)
      ) : (
        <LivePopup
          pluginId={target.pluginId}
          item={item}
          onClose={back}
          onPlay={(src, all) =>
            onPlay(
              emptyRequest({
                pluginId: target.pluginId,
                streamId: src.id,
                sourceLabel: src.label,
                title: item.title,
                poster: item.posterUrl,
                isLive: true,
                sources: all,
              }),
            )
          }
        />
      );
    } else if (isAnimeItem(item) && !item.isDir) {
      body = <MovieLayout {...layout} movie={res.movie} series={res.series} anime />;
    } else if (item.isDir && !seasons.length) {
      body = browse(item.title);
    } else if (item.isDir) {
      body = <SeriesLayout {...layout} series={res.series} seasons={seasons} />;
    } else {
      body = <MovieLayout {...layout} movie={res.movie} />;
    }
  }

  // Trapped: the home or search underneath stays mounted with its focusables.
  return (
    <TVFocusGuideView style={styles.root} trapFocusLeft trapFocusRight trapFocusUp trapFocusDown>
      <FadeAway away={leaving} onDone={() => onBackRef.current()} duration={LEAVE_MS} style={StyleSheet.absoluteFill}>
        <DetailsReveal>
          {body}
          {/* Nothing to wait for: no backdrop of the page's own. */}
          {target.view === 'browse' ||
          error ||
          (res?.item && (res.item.mediaType === 'live' || (res.item.isDir && !(res.series?.seasons ?? []).length))) ? (
            <RevealOnMount />
          ) : null}
        </DetailsReveal>
        <Presence>
          {peek ? (
            // The home's "Dettagli" popup, so both look and work the same.
            <MediaInfoPopup
              pluginId={peek.open.pluginId}
              mediaId={peek.open.mediaId}
              title={peek.title}
              poster={peek.image}
              rating={peek.open.item?.rating}
              year={peek.open.item?.year}
              plot={peek.open.item?.extra?.plot}
              tag={peek.rel ?? ''}
              W={L.W}
              H={L.H}
              open={{
                label: peek.open.mediaType === 'series' ? 'Episodi' : 'Vai ai dettagli',
                icon: peek.open.mediaType === 'series' ? 'playlist' : 'info',
                onPress: () => {
                  setPeek(null);
                  onOpen(peek);
                },
              }}
              onClose={closePeek}
            />
          ) : null}
        </Presence>
      </FadeAway>
    </TVFocusGuideView>
  );
}

const styles = scaledStyles({
  // Transparent: the page (DetailsReveal) fades in over the home.
  root: {...StyleSheet.absoluteFillObject},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 64},
  title: {color: colors.textHigh, fontSize: 36, fontWeight: '700', textAlign: 'center'},
  message: {color: colors.textMid, fontSize: 24, marginTop: 16, textAlign: 'center'},
  actions: {flexDirection: 'row', gap: 24, marginTop: 40},
});
