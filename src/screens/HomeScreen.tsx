// Home shell: loads plugins + continue watching, applies the profile's
// plugin/catalog prefs, and hosts the side nav over the active plugin page.
// Details pages stack on top of it (and of the full search); only the top
// one is mounted.

import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Animated, StyleSheet, View} from 'react-native';
import {Presence, useInOut} from '../components/Motion';
import {Text} from '../components/Text';
import {useKeplerBackHandler, useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {DetailsScreen} from '../details/DetailsScreen';
import {LivePopup} from '../details/LivePopup';
import {pluginSupportsDownload} from '../downloads/format';
import {PlayerScreen} from '../player/PlayerScreen';
import {ErrorBoundary} from '../components/ErrorBoundary';
import {remoteAccessAsking, setRemoteEnabled, setRemotePlayHandler} from '../core/remote';
import {emptyRequest, PlayRequest, progressSettled, requestFromCw} from '../player/session';
import {ContextMenu, MenuAction} from '../components/ContextMenu';
import {FocusButton} from '../components/FocusButton';
import {MediaInfoPopup} from '../details/MediaInfoPopup';
import * as perf from '../core/perf';
import {GrpcError, GrpcStatus} from '../core/grpcWeb';
import {mycelium} from '../core/api';
import {deleteProgress, fetchContinueWatching} from '../core/cwOffline';
import {canSave, myList, myListItemFrom, myListMessage, useMyList} from '../core/myList';
import {applyCatalogPrefs, applyPluginPrefs, isPluginReady, parsePluginPrefs} from '../core/prefs';
import type {CatalogDef, CatalogItem, ContinueWatchingItem, PluginInfo} from '../gen/media';
import {useHomeLayout} from '../home/layout';
import {CalendarScreen} from '../home/CalendarScreen';
import {MyListScreen} from '../home/MyListScreen';
import {PluginHome} from '../home/PluginHome';
import type {CardModel, OpenTarget} from '../home/model';
import {SLIDE} from '../components/SlideIn';
import {NAV_IN_MS, NAV_OUT_MS, PluginNav, prefetchPluginIcons} from '../home/PluginNav';
import {QuickSearch} from '../home/QuickSearch';
import {AudioHome} from '../audio/AudioHome';
import {AudioList, PlayOptions} from '../audio/AudioList';
import {audio, useAudio} from '../audio/controller';
import {audioHistory} from '../audio/history';
import {NowPlaying} from '../audio/NowPlaying';
import {audioKindOf, AudioTrack, pluginAudioKind, trackFromCw, trackOf} from '../audio/track';
import {useAudioHost} from '../audio/useAudioHost';
import {errorText, useAuth} from '../state/auth';
import {SearchScreen, type SeededResults} from '../search/SearchScreen';
import {SettingsScreen} from './SettingsScreen';
import {colors, font, scaledStyles, space} from '../theme';
import {Spinner} from '../components/Spinner';

// Back at the root only exits on a second press within this window, like
// home_view.dart's _handleRootBack.
const EXIT_CONFIRM_MS = 2000;
// How often the plugin list is re-read while the plugin on screen is still
// syncing (a plugin's first sync takes tens of seconds).
const PLUGIN_SYNC_MS = 15000;
/** The same, for a plugin in error or still to configure. */
const PLUGIN_DOWN_MS = 60000;
/** The same, with no plugin at all or a server that didn't answer. */
const NO_PLUGIN_MS = 15000;
// A panel closing unmounts first, then focus goes back to the row: an
// explicit focus can't leave a still-mounted focus trap. The card the native
// engine picks meanwhile is ignored by the row (useFocusGate).
const REFOCUS_AFTER_HIDE_MS = 50;
const MY_LIST = 'La mia lista';
const CALENDAR = 'Calendario';
const SETTINGS = 'Impostazioni';
const NOW_PLAYING = 'In riproduzione';

function NotReady({plugin, onOpenNav}: {plugin: PluginInfo; onOpenNav: () => void}) {
  const text = plugin.needsConfig
    ? 'Questo plugin va configurato dalle impostazioni.'
    : plugin.statusLabel === 'syncing'
    ? `Sincronizzazione in corso…${plugin.statusDetail ? `\n${plugin.statusDetail}` : ''}`
    : plugin.statusLabel === 'error'
    ? `Errore plugin${plugin.statusDetail ? `: ${plugin.statusDetail}` : ''}`
    : 'Nessun catalogo disponibile.';
  return (
    <View style={styles.center}>
      <Text style={styles.title}>{plugin.name || plugin.pluginId}</Text>
      <Text style={styles.message}>{text}</Text>
      {/* The nav is away here, so this page is all there is: without a control
          the D-pad has nothing to land on. It opens the nav, to pick another
          plugin. */}
      <View style={styles.actions}>
        <FocusButton label="Menu plugin" primary onPress={onOpenNav} hasTVPreferredFocus />
      </View>
    </View>
  );
}

/** "Show · Episode" for a CW episode, else the card's title. */
function menuTitle(card: CardModel): string {
  const show = card.open.cw?.navigationContext ?? '';
  return show && show.toLowerCase() !== card.title.toLowerCase() ? `${show} · ${card.title}` : card.title;
}

export function HomeScreen() {
  const {profile, exitProfile, sessionExpired} = useAuth();
  const L = useHomeLayout();
  const keplerBack = useKeplerBackHandler();
  // The server's list as fetched; the profile's order/visibility applied on
  // top. Saving prefs must not refetch: that dropped the list for a moment,
  // the spinner replaced everything and the settings page open on top closed
  // before the change was even confirmed.
  const [rawPlugins, setRawPlugins] = useState<PluginInfo[] | null>(null);
  const [cw, setCw] = useState<ContinueWatchingItem[]>([]);
  // The row on screen: what an unreachable server leaves up, with what was
  // watched offline laid over it (cwOffline.fetchContinueWatching).
  const cwRef = useRef(cw);
  cwRef.current = cw;
  const [error, setError] = useState('');
  /** Bumped by a failed silent re-read: nothing else changes there, and the
   * poll below is keyed on it to try again. */
  const [retryTick, setRetryTick] = useState(0);
  // By id: reordering or hiding plugins keeps the one on screen.
  const [selectedId, setSelectedId] = useState('');
  const [navOpen, setNavOpen] = useState(false);
  const [refocus, setRefocus] = useState({token: 0, restore: false});
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** The nav reopens on this action (back from settings or La mia lista). */
  const [backTo, setBackTo] = useState('');
  // A full page over the home, opened from the side nav (back there on close).
  const [page, setPage] = useState<'mylist' | 'calendar' | null>(null);
  const pageOpen = page !== null;
  const myListOpen = page === 'mylist';
  const [pageEmpty, setPageEmpty] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  // Inside a profile: a phone on the home network can drive this TV
  // (core/remote.ts).
  useEffect(() => {
    setRemoteEnabled(true);
    return () => setRemoteEnabled(false);
  }, []);
  const [player, openPlayer] = useState<PlayRequest | null>(null);
  // One sound at a time, and the decoder to the film.
  const setPlayer = useCallback((p: PlayRequest | null) => {
    if (p) {
      audio.releaseForVideo();
    }
    openPlayer(p);
  }, []);
  // A phone's "Guarda su TV": like resuming from Continue Watching (the
  // player loads the episode list itself), over whatever was open — a
  // player included, which is replaced (its key is the stream).
  useEffect(() => {
    setRemotePlayHandler(p => {
      setLive(null);
      setNowPlaying(false);
      setPlayer(
        emptyRequest({
          pluginId: p.pluginId,
          streamId: p.streamId,
          sourceLabel: p.sourceLabel,
          parentId: p.parentId,
          title: p.title,
          showTitle: p.showTitle,
          poster: p.poster,
          backdrop: p.backdrop,
          plot: p.plot,
          seasonNumber: p.seasonNumber,
          episodeNumber: p.episodeNumber,
          startAt: p.startAt,
          isLive: p.isLive,
          takeOver: true,
        }),
      );
    });
    return () => setRemotePlayHandler(null);
  }, [setPlayer]);
  const [fullSearch, setFullSearch] = useState<{query: string; results?: SeededResults} | null>(null);
  const [stack, setStack] = useState<OpenTarget[]>([]);
  // Music and podcasts: their lists one over the other, and the player's
  // page over them. The sound doesn't depend on any of these (audio/controller).
  const [audioStack, setAudioStack] = useState<{pluginId: string; item: CatalogItem}[]>([]);
  const [nowPlaying, setNowPlaying] = useState(false);
  const audioOpen = audioStack.length > 0 || nowPlaying;
  const hasAudio = useAudio().active;
  const [live, setLive] = useState<OpenTarget | null>(null);
  const [detailsRefocus, setDetailsRefocus] = useState(0);
  const [settingsRefocus, setSettingsRefocus] = useState(0);
  const [toast, setToast] = useState('');
  const [menu, setMenu] = useState<{card: CardModel; def?: CatalogDef} | null>(null);
  const [info, setInfo] = useState<CardModel | null>(null);
  const lastBack = useRef(0);
  /** The card focus is on in the home's active row (PluginHome). */
  const cardIndex = useRef(0);

  const prefs = useMemo(() => parsePluginPrefs(profile?.preferencesJson ?? ''), [profile]);
  const {supported: myListSupported} = useMyList();

  // La mia lista belongs to the profile: reloaded whenever it changes (the
  // store drops an answer meant for the profile just left).
  const profileId = profile?.profileId ?? '';
  useEffect(() => {
    if (profileId) {
      myList.refresh();
    }
  }, [profileId]);

  // keepList: the silent re-read a syncing plugin triggers keeps what's on
  // screen until the new list lands (dropping it put the spinner over the
  // whole home, as saving prefs used to).
  const load = useCallback(
    async (keepList = false) => {
      // A silent re-read leaves the error up until the server does answer.
      if (!keepList) {
        setError('');
        setRawPlugins(null);
      }
      try {
        const [list, items] = await Promise.all([mycelium.listPlugins(), fetchContinueWatching(cwRef.current)]);
        setError('');
        setRawPlugins(list);
        prefetchPluginIcons(list.map(p => p.pluginId));
        setCw(items);
      } catch (e) {
        // The device's token is no longer valid: re-pair, "Riprova" can't help.
        if (e instanceof GrpcError && e.code === GrpcStatus.UNAUTHENTICATED) {
          // Every call also carries x-profile-session, and the server answers
          // the same status when the *profile's* session was revoked instead
          // (a new PIN does that on every device, see settings/ProfilePage).
          // With one open the refusal can be the profile's alone: back to the
          // picker, which asks the PIN again and keeps this device paired,
          // rather than a re-pair only the server's dashboard can undo.
          if (mycelium.creds.profileSession) {
            exitProfile();
            return;
          }
          sessionExpired();
          return;
        }
        // A silent re-read must not tear down what is on screen: an empty
        // list is the "no plugin" page, and that unmounts the settings page,
        // the player, the details, La mia lista and Calendario over the home.
        // What is up stays as it is, and the tick re-arms the poll below,
        // since nothing else changed here.
        if (keepList) {
          setRetryTick(n => n + 1);
          return;
        }
        setError(errorText(e));
        setRawPlugins([]);
      }
    },
    // exitProfile is stable too (auth.tsx builds it with no deps), so this
    // identity does not change on a profile change.
    [sessionExpired, exitProfile],
  );

  // Known before any of their cards is opened from another page.
  useMemo(() => rawPlugins?.forEach(pluginAudioKind), [rawPlugins]);
  const plugins = useMemo(() => (rawPlugins ? applyPluginPrefs(rawPlugins, prefs) : null), [rawPlugins, prefs]);

  useEffect(() => {
    load();
  }, [load]);

  // What is over the row when a deferred refocus lands, same list as the
  // `inactive` flag handed to PluginHome. It is read inside the timeout, not
  // at call time: the press that closes a panel can open something over the
  // row in the same tick (a Live result in the quick search, "Riproduci" in
  // the card menu once getStreams answers), so it is only known once this
  // tick is over.
  const coveredRef = useRef(false);
  coveredRef.current =
    stack.length > 0 ||
    !!fullSearch ||
    pageOpen ||
    settingsOpen ||
    audioOpen ||
    navOpen ||
    !!player ||
    !!live ||
    !!menu ||
    !!info;

  const refocusRow = useCallback((restore: boolean, hide: () => void) => {
    hide();
    setTimeout(() => {
      // With something above, that view takes the focus: the row must not ask
      // for it on a card it is covering (as closePlayer / closeLive do).
      if (!coveredRef.current) {
        setRefocus(r => ({token: r.token + 1, restore}));
      }
    }, REFOCUS_AFTER_HIDE_MS);
  }, []);

  const closeNav = useCallback(() => refocusRow(false, () => setNavOpen(false)), [refocusRow]);

  // Back and the X can both fire for one close.
  const searchOpenRef = useRef(false);
  searchOpenRef.current = searchOpen;
  const closeSearch = useCallback(() => {
    if (!searchOpenRef.current) {
      return;
    }
    searchOpenRef.current = false;
    setSearchOpen(false);
    // Like closePlayer: with something above, the page takes the focus and
    // the row must not ask for it on a covered card.
    setTimeout(() => {
      if (!coveredRef.current) {
        setRefocus(r => ({token: r.token + 1, restore: true}));
      }
    }, REFOCUS_AFTER_HIDE_MS);
  }, []);

  const openFullSearch = useCallback((query: string, results?: SeededResults) => {
    searchOpenRef.current = false;
    setSearchOpen(false);
    setFullSearch({query, results});
  }, []);

  const closeFullSearch = useCallback(() => refocusRow(true, () => setFullSearch(null)), [refocusRow]);

  // openCatalogItem in pileus-player: live events get their own popup, a
  // Continue Watching card resumes, everything else opens its details.
  const playAudio = useCallback((tracks: AudioTrack[], o: PlayOptions & {from?: number} = {}) => {
    const {source, ...rest} = o;
    const t = tracks[rest.index ?? 0];
    if (!t) {
      return;
    }
    if (source) {
      audioHistory.addRecentList(t.pluginId, source);
    }
    // What is already playing is shown, not started over.
    if (rest.shuffle || !audio.playing || audio.track?.id !== t.id || audio.track.pluginId !== t.pluginId) {
      audio.play(tracks, {...rest, context: source?.title});
    }
    setNowPlaying(true);
  }, []);
  const openAudio = useCallback(
    (pluginId: string, item: CatalogItem) => {
      if (item.isDir) {
        setAudioStack(st => [...st, {pluginId, item}]);
      } else {
        playAudio([trackOf(pluginId, item)]);
      }
    },
    [playAudio],
  );

  const openItem = useCallback(
    (card: CardModel) => {
      if (audioKindOf(card.open.pluginId, card.open.cw ? '' : card.open.mediaType)) {
        if (card.open.cw) {
          playAudio([trackFromCw(card.open.cw)], {from: card.open.cw.progressTime});
        } else if (card.open.item) {
          openAudio(card.open.pluginId, card.open.item);
        }
        return;
      }
      if (card.open.cw) {
        setPlayer(requestFromCw(card.open.cw));
        return;
      }
      // A live folder (a channel list) browses like any folder.
      if (card.open.mediaType === 'live' && card.open.item && !card.open.isDir) {
        setLive(card.open);
        return;
      }
      setStack(st => [...st, card.open]);
    },
    [openAudio, playAudio, setPlayer],
  );

  const openFromInfo = useCallback((card: CardModel) => {
    setInfo(null);
    setStack(st => [...st, card.open]);
  }, []);

  const refreshCw = useCallback(() => {
    // After the closing player's final save, or the row shows the position
    // before it (a phone's "Guarda qui" a few seconds on).
    progressSettled()
      .then(() => fetchContinueWatching(cwRef.current))
      .then(setCw)
      .catch(() => {});
  }, []);
  useAudioHost({videoOpen: !!player, onProgress: refreshCw});

  // Back from the player: the CW row picks up the new position (the effect
  // below, once the player is gone and its final save sent); focus goes
  // back to whatever was under it.
  const hadPlayer = useRef(false);
  useEffect(() => {
    if (player) {
      hadPlayer.current = true;
    } else if (hadPlayer.current) {
      hadPlayer.current = false;
      refreshCw();
    }
  }, [player, refreshCw]);

  const closePlayer = useCallback(() => {
    if (audioOpen) {
      setPlayer(null);
    } else if (settingsOpen) {
      setPlayer(null);
      setSettingsRefocus(t => t + 1);
    } else if (stack.length) {
      setPlayer(null);
      setDetailsRefocus(t => t + 1);
    } else if (fullSearch || pageOpen) {
      setPlayer(null);
    } else {
      refocusRow(true, () => setPlayer(null));
    }
  }, [audioOpen, settingsOpen, stack.length, fullSearch, pageOpen, refocusRow, setPlayer]);

  const closeLive = useCallback(() => {
    if (stack.length) {
      // The details page under it doesn't take focus back by itself when
      // uncovered (only on a refocus token), like after the player.
      setLive(null);
      setDetailsRefocus(t => t + 1);
    } else if (fullSearch || pageOpen) {
      setLive(null);
    } else {
      refocusRow(true, () => setLive(null));
    }
  }, [stack.length, fullSearch, pageOpen, refocusRow]);

  // The player's page, else the list on top. What is under it takes the focus
  // back itself but for the home's rows and the details.
  const closeAudio = useCallback(() => {
    const pop = () => (nowPlaying ? setNowPlaying(false) : setAudioStack(st => st.slice(0, -1)));
    if (audioStack.length > (nowPlaying ? 0 : 1) || fullSearch || pageOpen) {
      pop();
    } else if (stack.length) {
      pop();
      setDetailsRefocus(t => t + 1);
    } else {
      refocusRow(true, pop);
    }
  }, [nowPlaying, audioStack.length, fullSearch, pageOpen, stack.length, refocusRow]);

  // Over La mia lista the page puts focus back itself (it was "covered").
  const closeMenu = useCallback(
    () => (pageOpen ? setMenu(null) : refocusRow(true, () => setMenu(null))),
    [pageOpen, refocusRow],
  );
  const closeInfo = useCallback(
    () => (pageOpen ? setInfo(null) : refocusRow(true, () => setInfo(null))),
    [pageOpen, refocusRow],
  );

  const toggleMyList = useCallback((card: CardModel) => {
    const o = card.open;
    if (!o.item) {
      return;
    }
    myList.toggle(myListItemFrom(o.pluginId, o.item, {mediaType: o.mediaType})).then(r => setToast(myListMessage(r)));
  }, []);

  const openMyList = useCallback(() => {
    setNavOpen(false);
    setPage('mylist');
  }, []);
  const closeMyList = useCallback(() => {
    setPage(null);
    setBackTo(MY_LIST);
    setNavOpen(true);
  }, []);
  const openCalendar = useCallback(() => {
    setNavOpen(false);
    setPage('calendar');
  }, []);
  const closeCalendar = useCallback(() => {
    setPage(null);
    setBackTo(CALENDAR);
    setNavOpen(true);
  }, []);

  // "Riproduci" from the card menu: the first source, like _fetchAndPlay.
  const playFirstSource = useCallback(
    async (card: CardModel) => {
      const o = card.open;
      try {
        const sources = await mycelium.getStreams(o.pluginId, o.mediaId);
        if (!sources.length) {
          setToast('Nessuna sorgente disponibile.');
          return;
        }
        const it = o.item;
        setPlayer(
          emptyRequest({
            pluginId: o.pluginId,
            streamId: sources[0].id,
            sourceLabel: sources[0].label,
            title: o.title,
            poster: it?.extra?.cover_url || it?.extra?.fanart_url || it?.posterUrl || '',
            plot: it?.extra?.plot ?? '',
            rating: it?.rating ?? 0,
            year: it?.year ?? 0,
            sources,
          }),
        );
      } catch (e) {
        setToast(`Impossibile avviare la riproduzione: ${errorText(e)}`);
      }
    },
    [setPlayer],
  );

  // Long-press menu (_CardContextMenu / _CwContextMenu in pileus-player).
  const menuActions = useMemo((): MenuAction[] => {
    if (!menu) {
      return [];
    }
    const {card, def} = menu;
    const cwItem = card.open.cw;
    if (cwItem) {
      return [
        {
          icon: 'info',
          label: 'Dettagli',
          // The same popup as every other card (plot, cast…); its "Episodi"
          // / "Vai ai dettagli" opens the page (not the resume, so no cw).
          // No poster of its own: the card's is a landscape still, the
          // popup takes the title's from GetDetails.
          onPress: () => {
            setMenu(null);
            setInfo({...card, title: card.open.title || card.title, image: '', open: {...card.open, cw: undefined}});
          },
        },
        {
          icon: 'delete',
          label: 'Rimuovi dai continua a guardare',
          destructive: true,
          onPress: () => {
            closeMenu();
            setCw(items => items.filter(i => !(i.pluginId === cwItem.pluginId && i.mediaId === cwItem.mediaId)));
            // The queue's deleteProgress, not mycelium's: offline it queues the
            // removal (and drops the row's pending write), so the replayed
            // heartbeat can't bring the card back.
            deleteProgress(cwItem.pluginId, cwItem.mediaId).catch(e => {
              setToast(`Impossibile rimuovere: ${errorText(e)}`);
              refreshCw();
            });
          },
        },
        {icon: 'close', label: 'Annulla', onPress: closeMenu},
      ];
    }
    const mt = card.open.mediaType;
    const out: MenuAction[] = [];
    if (mt !== 'live') {
      out.push({
        icon: 'info',
        label: 'Dettagli',
        onPress: () => {
          setMenu(null);
          setInfo(card);
        },
      });
      // A series' episodes are one press away from "Dettagli" (its
      // "Episodi" button), so the menu doesn't list them twice.
      if (mt !== 'series') {
        out.push({
          icon: 'play',
          label: 'Riproduci',
          onPress: () => {
            closeMenu();
            playFirstSource(card);
          },
        });
      }
    }
    if (myListSupported && canSave(mt) && card.open.item) {
      const saved = myList.contains(card.open.pluginId, card.open.mediaId);
      out.push({
        icon: saved ? 'check' : 'add',
        label: saved ? 'Rimuovi da La mia lista' : 'Aggiungi a La mia lista',
        onPress: () => {
          closeMenu();
          toggleMyList(card);
        },
      });
    }
    if (def?.liveRefreshable) {
      out.push({
        icon: 'refresh',
        label: 'Aggiorna ora',
        onPress: () => {
          closeMenu();
          mycelium
            .triggerRefresh(card.open.pluginId)
            .then(r =>
              setToast(r.message || (r.ok ? 'Aggiornamento avviato.' : "Impossibile avviare l'aggiornamento.")),
            )
            .catch(e => setToast(`Impossibile avviare l'aggiornamento: ${errorText(e)}`));
        },
      });
    }
    out.push({icon: 'close', label: 'Annulla', onPress: closeMenu});
    return out;
  }, [menu, closeMenu, playFirstSource, refreshCw, myListSupported, toggleMyList]);

  const openMenu = useCallback((card: CardModel, def?: CatalogDef) => {
    const mt = card.open.mediaType;
    // Same gate as _handleLongPress: the menu's actions were built for
    // these kinds; a live_refreshable catalog still gets "Aggiorna ora".
    if (!card.open.cw && mt !== 'series' && mt !== 'movie' && mt !== 'episode' && !def?.liveRefreshable) {
      return;
    }
    setMenu({card, def});
  }, []);

  const popDetails = useCallback(() => {
    const last = stack.length === 1;
    if (last && !fullSearch && !pageOpen) {
      refocusRow(true, () => setStack(st => st.slice(0, -1)));
    } else {
      setStack(st => st.slice(0, -1));
    }
  }, [stack.length, fullSearch, pageOpen, refocusRow]);

  // A server without La mia lista: its page can't stay open.
  useEffect(() => {
    if (!myListSupported && myListOpen) {
      closeMyList();
    }
  }, [myListSupported, myListOpen, closeMyList]);

  const selected = Math.max(0, plugins?.findIndex(p => p.pluginId === selectedId) ?? 0);
  const plugin = plugins?.length ? plugins[selected] : undefined;
  // Memoised: the shell re-renders on every nav, details and player change,
  // and a fresh array here (applyCatalogPrefs builds one whenever the profile
  // has a saved order for the plugin, cw.filter always does) restarts
  // PluginHome's live-row timer and recomputes its rows on every one of them.
  const pluginCatalogs = useMemo(
    () => (plugin ? applyCatalogPrefs(plugin.pluginId, plugin.catalogs, prefs) : []),
    [plugin, prefs],
  );
  const pluginCw = useMemo(() => cw.filter(i => i.pluginId === plugin?.pluginId), [cw, plugin]);
  const pluginNames = useMemo(
    () => Object.fromEntries((plugins ?? []).map(p => [p.pluginId, p.name || p.pluginId])),
    [plugins],
  );
  // The side menu's order, for the plugin filters of Calendario and La mia lista.
  const pluginOrder = useMemo(() => (plugins ?? []).map(p => p.pluginId), [plugins]);
  // The nav's own two props, memoised for the same reason as the ones above:
  // PluginNav is mounted even with the panel away, and a fresh array and a
  // fresh callback here rebuilt all its rows on every re-render of the shell.
  const selectPlugin = useCallback(
    (i: number) => {
      const picked = plugins?.[i];
      if (picked?.pluginId !== plugin?.pluginId) {
        perf.begin('plugin mount');
        perf.begin('plugin switch');
      }
      setSelectedId(picked?.pluginId ?? '');
      closeNav();
    },
    [plugins, plugin, closeNav],
  );
  const navActions = useMemo(
    () => [
      ...(hasAudio
        ? [
            {
              label: NOW_PLAYING,
              icon: 'equalizer' as const,
              onPress: () => {
                setNavOpen(false);
                setNowPlaying(true);
              },
            },
          ]
        : []),
      ...(myListSupported ? [{label: MY_LIST, icon: 'bookmark' as const, onPress: openMyList}] : []),
      {label: CALENDAR, icon: 'calendar' as const, onPress: openCalendar},
      {label: SETTINGS, icon: 'settings' as const, onPress: () => setSettingsOpen(true)},
    ],
    [hasAudio, myListSupported, openMyList, openCalendar],
  );
  const ready = plugin ? isPluginReady(plugin) : false;
  const audioPlugin = useMemo(
    () => (plugin && pluginAudioKind(plugin) ? {...plugin, catalogs: pluginCatalogs} : null),
    [plugin, pluginCatalogs],
  );
  // An open nav is closable whatever is behind it: the plugin on screen may be
  // one in error or to configure, and → / Back still have to put it away.
  const canCloseNav = navOpen;
  const onPill = useRef(false);

  // The server may still be syncing the plugin on screen and finish seconds
  // after the list was read: re-read it while that plugin is syncing, or
  // "Sincronizzazione in corso…" would stay up for good. A plugin to
  // configure or in error changes too, but not by the second (a site back up,
  // credentials typed on the dashboard): it is re-read at a slower pace.
  useEffect(() => {
    if (!plugin || ready) {
      return;
    }
    const t = setTimeout(() => load(true), plugin.statusLabel === 'syncing' ? PLUGIN_SYNC_MS : PLUGIN_DOWN_MS);
    return () => clearTimeout(t);
  }, [plugin, ready, retryTick, load]);

  // No plugin at all (a new server) or a server that didn't answer: the list
  // is read again on its own, so the home comes up as soon as there is one.
  // Not under the settings page or the player opened from there: the home
  // replacing the no-plugin page would unmount them. Not when the prefs hide
  // every plugin either: the server has nothing new to say.
  const noPlugins = !!rawPlugins && !rawPlugins.length;
  useEffect(() => {
    if (!noPlugins || settingsOpen || player) {
      return;
    }
    const t = setTimeout(() => load(true), NO_PLUGIN_MS);
    return () => clearTimeout(t);
  }, [noPlugins, rawPlugins, settingsOpen, player, retryTick, load]);

  // Back closes search or the nav when open; otherwise the first press only shows
  // "Premi di nuovo per uscire" and a second one within the window exits.
  // Settings and full search handle their own Back (this listener may be
  // newer, so it steps aside while they're up).
  useEffect(() => {
    const sub = keplerBack.addEventListener('hardwareBackPress', () => {
      // A phone's request is on screen (components/RemoteAccessDialog), whose
      // Back is Rifiuta: this listener may be newer than its own, so it steps
      // aside or two presses would leave the app instead of refusing.
      if (remoteAccessAsking()) {
        return false;
      }
      if (settingsOpen || fullSearch || pageOpen || stack.length || audioOpen || player || live || menu || info) {
        return false;
      }
      if (searchOpen) {
        closeSearch();
        return true;
      }
      if (canCloseNav) {
        closeNav();
        return true;
      }
      // "Nessun contenuto": Back goes to the menu, like ←.
      if (pageEmpty && ready) {
        setBackTo('');
        setNavOpen(true);
        return true;
      }
      const now = Date.now();
      if (now - lastBack.current < EXIT_CONFIRM_MS) {
        keplerBack.exitApp();
        return true;
      }
      // Deep in a row, Back goes home first: back to its first card (a
      // long single-row plugin took ages of ← to reach the menu), with the
      // exit prompt already up, so one more press leaves.
      if (cardIndex.current > 0) {
        setRefocus(r => ({token: r.token + 1, restore: false}));
      }
      lastBack.current = now;
      setToast('Premi di nuovo per uscire');
      return true;
    });
    return () => sub.remove();
  }, [
    settingsOpen,
    fullSearch,
    pageOpen,
    stack.length,
    audioOpen,
    player,
    live,
    menu,
    info,
    searchOpen,
    canCloseNav,
    pageEmpty,
    ready,
    closeNav,
    closeSearch,
    keplerBack,
  ]);

  useEffect(() => {
    if (!toast) {
      return;
    }
    const t = setTimeout(() => setToast(''), EXIT_CONFIRM_MS - 200);
    return () => clearTimeout(t);
  }, [toast]);

  // → closes the nav; ← at its edge does nothing (focus is trapped in it).
  // Whatever is over the home takes the keys instead (a phone's request, the
  // player, a popup…): → there must not close the nav behind them.
  // Registered once: kepler re-subscribes the native listener whenever the
  // handler identity changes (as in PlayerScreen).
  const keyHandler = useRef<Parameters<typeof useTVEventHandler>[0]>(() => {});
  keyHandler.current = evt => {
    if (
      !canCloseNav ||
      settingsOpen ||
      pageOpen ||
      audioOpen ||
      remoteAccessAsking() ||
      stack.length > 0 ||
      player ||
      live ||
      menu ||
      info ||
      evt.eventKeyAction === 1
    ) {
      return;
    }
    if (evt.eventType === 'right' && !onPill.current) {
      closeNav();
    }
  };
  useTVEventHandler(useCallback(evt => keyHandler.current(evt), []));

  const playerView = player ? (
    <ErrorBoundary key={`eb${player.streamId}`} name="player" onReset={closePlayer}>
      <PlayerScreen
        key={player.streamId}
        request={player}
        onExit={closePlayer}
        onOpenEpisode={target => {
          setPlayer(null);
          setStack(st => [...st, target]);
        }}
      />
    </ErrorBoundary>
  ) : null;

  if (plugins === null) {
    return (
      <View style={styles.center}>
        <Spinner size="large" />
      </View>
    );
  }

  if (!plugins.length) {
    // The profile's prefs can hide every plugin, from this TV or from another
    // device of the profile: the empty state must still reach Settings, or
    // hiding the last plugin leaves no way to bring it back.
    if (settingsOpen) {
      return (
        <View style={styles.root}>
          <SettingsScreen
            onPlay={setPlayer}
            refocus={settingsRefocus}
            covered={!!player}
            onClose={() => setSettingsOpen(false)}
          />
          {playerView}
        </View>
      );
    }
    // The server answered with plugins the prefs hide: "Riprova" would fetch
    // the same list, so the way out is the settings page.
    const hiddenByPrefs = !!rawPlugins?.length;
    const title = error
      ? 'Impossibile raggiungere il server'
      : hiddenByPrefs
      ? 'Tutti i plugin sono nascosti'
      : 'Nessun plugin installato';
    const message =
      error ||
      (hiddenByPrefs
        ? 'Questo profilo li ha nascosti tutti: per rivederli, riattivali da Impostazioni → Plugin.'
        : "I plugin si installano dalla dashboard di Mycelium, nel browser. Appena ce n'è uno, la home compare da sola.");
    return (
      <View style={styles.center}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.message}>{message}</Text>
        <View style={styles.actions}>
          {hiddenByPrefs ? null : <FocusButton label="Riprova" primary onPress={() => load()} hasTVPreferredFocus />}
          <FocusButton
            label="Impostazioni"
            primary={hiddenByPrefs}
            onPress={() => setSettingsOpen(true)}
            hasTVPreferredFocus={hiddenByPrefs}
          />
          <FocusButton label="Cambia profilo" onPress={exitProfile} />
        </View>
      </View>
    );
  }

  if (!plugin) {
    return null;
  }

  // A page or a popup over the home (not the side nav, nor the quick search).
  const covered =
    settingsOpen || pageOpen || !!fullSearch || stack.length > 0 || audioOpen || !!player || !!live || !!menu || !!info;
  return (
    <View style={styles.root}>
      {ready && audioPlugin ? (
        <AudioHome
          key={plugin.pluginId}
          plugin={audioPlugin}
          cw={pluginCw}
          inactive={covered || navOpen || searchOpen}
          onOpenNav={() => {
            setBackTo('');
            setNavOpen(true);
          }}
          onOpenSearch={() => setSearchOpen(true)}
          onOpen={item => openAudio(plugin.pluginId, item)}
          onResume={(t, from) => playAudio([t], {from})}
          onToast={setToast}
        />
      ) : ready ? (
        <PluginHome
          key={plugin.pluginId}
          plugin={plugin}
          catalogs={pluginCatalogs}
          cw={pluginCw}
          L={L}
          navOpen={navOpen}
          inactive={covered || navOpen || searchOpen}
          refocus={refocus}
          onOpenNav={() => {
            setBackTo('');
            setNavOpen(true);
          }}
          onOpenSearch={() => setSearchOpen(true)}
          onOpenItem={openItem}
          onCardMenu={openMenu}
          onEmptyChange={setPageEmpty}
          cardIndex={cardIndex}
        />
      ) : (
        <NotReady
          plugin={plugin}
          onOpenNav={() => {
            setBackTo('');
            setNavOpen(true);
          }}
        />
      )}
      {ready ? (
        <QuickSearch
          // Not the bare plugin id: PluginHome, its sibling, has that key, and
          // with two siblings sharing a key React lost track of one — every
          // plugin switch left the old home mounted (and on screen) behind
          // the new one, until the 2018 Samsung TV ran out of memory.
          key={`search:${plugin.pluginId}`}
          plugin={plugin}
          L={L}
          open={searchOpen && !settingsOpen}
          onClose={closeSearch}
          onOpenItem={openItem}
          onOpenFullSearch={openFullSearch}
          onRemoteOpen={() => setSearchOpen(true)}
        />
      ) : null}
      {/* Same plain scrim as home_view.dart while the nav is out. */}
      {/* Kept under the settings page: it fades away onto the open nav. */}
      {ready && !pageOpen ? <NavScrim leaving={!navOpen} instant={!!backTo || settingsOpen} /> : null}
      {/* Always mounted (PluginNav: off-screen while closed). */}
      {!pageOpen ? (
        <PluginNav
          covered={settingsOpen}
          onPill={onPill}
          instant={!!backTo || settingsOpen}
          closing={!navOpen}
          plugins={plugins}
          selected={selected}
          L={L}
          focusAction={backTo}
          onSelect={selectPlugin}
          actions={navActions}
        />
      ) : null}
      {settingsOpen ? (
        <SettingsScreen
          onPlay={setPlayer}
          refocus={settingsRefocus}
          covered={!!player}
          onClose={() => {
            setBackTo(SETTINGS);
            setSettingsOpen(false);
          }}
        />
      ) : null}
      {myListOpen ? (
        <MyListScreen
          L={L}
          covered={stack.length > 0 || audioOpen || !!player || !!live || !!menu || !!info}
          pluginNames={pluginNames}
          pluginOrder={pluginOrder}
          hiddenPlugins={prefs.hidden}
          onClose={closeMyList}
          onOpenItem={openItem}
          onCardMenu={card => openMenu(card)}
        />
      ) : null}
      {page === 'calendar' ? (
        <CalendarScreen
          L={L}
          covered={stack.length > 0 || audioOpen || !!player || !!live || !!menu || !!info}
          pluginNames={pluginNames}
          pluginOrder={pluginOrder}
          hiddenPlugins={prefs.hidden}
          onClose={closeCalendar}
          onOpenItem={openItem}
          onNotice={setToast}
        />
      ) : null}
      {fullSearch && ready ? (
        <ErrorBoundary name="search" onReset={closeFullSearch}>
          <SearchScreen
            plugin={plugin}
            initialQuery={fullSearch.query}
            initialResults={fullSearch.results}
            covered={stack.length > 0 || audioOpen || !!player || !!live}
            onClose={closeFullSearch}
            onOpenItem={openItem}
          />
        </ErrorBoundary>
      ) : null}
      {stack.length ? (
        <ErrorBoundary key={`eb${stack.length}`} name="details" onReset={popDetails}>
          <DetailsScreen
            key={`${stack.length}:${stack[stack.length - 1].mediaId}`}
            target={stack[stack.length - 1]}
            cw={cw}
            onBack={popDetails}
            onOpen={openItem}
            onPlay={setPlayer}
            refocus={detailsRefocus}
            covered={audioOpen || !!player || !!live}
            onToast={setToast}
            canDownload={pluginSupportsDownload(plugins.find(p => p.pluginId === stack[stack.length - 1].pluginId))}
          />
        </ErrorBoundary>
      ) : null}
      {audioStack.length ? (
        <ErrorBoundary key={`audio${audioStack.length}`} name="audio list" onReset={closeAudio}>
          <AudioList
            {...audioStack[audioStack.length - 1]}
            covered={nowPlaying || !!player}
            onBack={closeAudio}
            onOpen={item => openAudio(audioStack[audioStack.length - 1].pluginId, item)}
            onPlay={playAudio}
            onToast={setToast}
          />
        </ErrorBoundary>
      ) : null}
      {nowPlaying ? (
        <ErrorBoundary name="audio player" onReset={closeAudio}>
          <NowPlaying
            covered={!!player}
            onBack={closeAudio}
            onToast={setToast}
            onOpen={item => {
              setNowPlaying(false);
              openAudio(audio.track?.pluginId ?? '', item);
            }}
          />
        </ErrorBoundary>
      ) : null}
      <Presence>
        {live?.item ? (
          <ErrorBoundary name="live" onReset={() => setLive(null)}>
            <LivePopup
              pluginId={live.pluginId}
              item={live.item}
              onClose={closeLive}
              onPlay={(src, all) => {
                const it = live.item!;
                setLive(null);
                setPlayer(
                  emptyRequest({
                    pluginId: live.pluginId,
                    streamId: src.id,
                    sourceLabel: src.label,
                    title: it.title,
                    poster: it.posterUrl,
                    isLive: true,
                    sources: all,
                  }),
                );
              }}
            />
          </ErrorBoundary>
        ) : null}
      </Presence>
      <Presence>
        {menu && menuActions.length ? (
          <ContextMenu
            wide={!!menu.card.open.cw}
            title={menuTitle(menu.card)}
            actions={menuActions}
            onClose={closeMenu}
          />
        ) : null}
      </Presence>
      <Presence>
        {info ? (
          <MediaInfoPopup
            pluginId={info.open.pluginId}
            mediaId={info.open.mediaId}
            title={info.title}
            poster={info.open.item?.posterUrl ?? info.image}
            rating={info.open.item?.rating}
            year={info.open.item?.year}
            plot={info.open.item?.extra?.plot}
            W={L.W}
            H={L.H}
            // Straight on from the popup: no close-then-reopen to get there.
            open={
              info.open.mediaType === 'series'
                ? {label: 'Episodi', icon: 'playlist', onPress: () => openFromInfo(info)}
                : {label: 'Vai ai dettagli', icon: 'info', onPress: () => openFromInfo(info)}
            }
            onClose={closeInfo}
          />
        ) : null}
      </Presence>
      {playerView}
      {toast && !settingsOpen ? (
        <View style={styles.toast} pointerEvents="none">
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = scaledStyles({
  root: {flex: 1, backgroundColor: colors.bg},
  center: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.xl,
  },
  title: {color: colors.textHigh, fontSize: font.title, fontWeight: '700'},
  message: {color: colors.textMid, fontSize: font.body, marginTop: space.m, textAlign: 'center'},
  actions: {flexDirection: 'row', gap: space.m, marginTop: space.l},
  scrim: {...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.45)'},
  toast: {
    position: 'absolute',
    bottom: space.xl,
    alignSelf: 'center',
    paddingHorizontal: space.m,
    paddingVertical: space.s,
    borderRadius: 12,
    backgroundColor: colors.surface2,
    borderWidth: 1,
    borderColor: colors.border,
  },
  toastText: {color: colors.textHigh, fontSize: font.body},
});

/** The nav's scrim, fading with the panel. */
function NavScrim({leaving, instant}: {leaving: boolean; instant: boolean}) {
  // Same curve as the panel (SlideIn), so the two move together.
  const t = useInOut(leaving, 'navSlide', instant ? 0 : NAV_IN_MS, NAV_OUT_MS, SLIDE);
  return <Animated.View collapsable={false} style={[styles.scrim, {opacity: t}]} pointerEvents="none" />;
}
