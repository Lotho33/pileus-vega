// Series / anime details (series_page_layout/page.dart): season poster,
// info column, season pills and a 5-row episode window on the right,
// related titles in a footer. The window mounts its rows and a margin around
// them, each at its own absolute place, so the native focus engine can always
// reach the next one, the window follows focus (episodeWindow), and a season
// of 100+ episodes mounts 3 windows worth of rows instead of all of them.

import {languageBadges} from '../core/language';
import {episodeKindLabel} from '../core/episodeKind';
import {MetaWithKind} from '../components/MetaWithKind';
import React, {forwardRef, memo, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Animated, Easing, Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {FocusTint, Presence, useFocusScale} from '../components/Motion';
import {motionOn} from '../core/motion';
import {Text} from '../components/Text';
import {TVFocusGuideView, useKeplerBackHandler, useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {Icon} from '../components/Icon';
import {browseAll} from '../core/browseAll';
import {useMyList} from '../core/myList';
import {focusSoon, useFocusGate} from '../core/focus';
import {batchGroups, DownloadMeta} from '../downloads/batch';
import {DownloadDialog} from '../downloads/DownloadDialog';
import type {
  CatalogItem,
  ContinueWatchingItem,
  DetailsResponse,
  EpisodeInfo,
  SeasonInfo,
  SeriesDetails,
  StreamSource,
} from '../gen/media';
import {emptyRequest, PlayRequest} from '../player/session';
import type {HomeLayout} from '../home/layout';
import type {CardModel} from '../home/model';
import {colors, px, scaledStyles} from '../theme';
import {
  BackButton,
  Backdrop,
  catalogHPadRatio,
  contentScale,
  detailsEpisodeTileHRatio,
  detailsGapRatio,
  detailsInfoWRatio,
  detailsPosterWRatio,
  detailsVPadRatio,
  GenreChips,
  Poster,
} from './common';
import {MyListChip, PlotChip, TrailerChip} from './DetailActions';
import {FocusButton} from '../components/FocusButton';
import {infoFacts, PlotDialog} from './PlotDialog';
import {EpisodePopup} from './EpisodePopup';
import {episodeWindow, fmtAirDate, fmtStatus, relatedLists, seasonLabel} from './format';
import {RelatedRow} from './RelatedRow';
import {Spinner} from '../components/Spinner';
import {EpisodeNumbering} from '../gen/media';

const PAGE = 5;
/** Rows kept mounted around the window: ↓ needs the next one to exist. */
const BUFFER = PAGE;
// Seasons already read, and the season each series was left on, above the
// component: HomeScreen's details stack is a single slot, so opening a related
// title unmounts this page and Back remounts it. A cache in the instance died
// with it and re-read Browse for a season answered seconds before, on season 1.
const SEASONS_REMEMBERED = 48;
const seasonCache = new Map<string, EpisodeInfo[]>();
const lastSeasonIdx = new Map<string, number>();
/** A long session must not hold every series it visited: the oldest entry goes. */
const remember = (m: Map<string, unknown>) => {
  if (m.size > SEASONS_REMEMBERED) {
    m.delete(m.keys().next().value as string);
  }
};
const key = (pluginId: string, id: string) => pluginId + '\u0000' + id;
/** A ↓/→ this soon after an episode got focus is the press that moved it. */
const ENTRY_KEY_MS = 150;
/** ↓/↑ this soon after the previous one is the remote repeating a held key. */
const HOLD_REPEAT_MS = 400;
/** What kepler's useTVEventHandler is given: the page's handler, held in a ref. */
type TVHandler = Parameters<typeof useTVEventHandler>[0];
type TVEvent = Parameters<TVHandler>[0];
// season_pill.dart: sizes in units of pileus-player's 540-tall canvas (`k`):
// text 12 (bold when selected, same size), padding 12/6, radius 28, outline
// 1.5. Selected: filled primary; focused: primary 30% with a primary outline.
const SeasonPill = memo(
  forwardRef<
    View,
    {label: string; selected: boolean; k: number; onPress: () => void; onFocused?: (x: number, w: number) => void}
  >(function SeasonPill({label, selected, k, onPress, onFocused}, ref) {
    const [focused, setFocused] = useState(false);
    const box = useRef({x: 0, w: 0});
    const zoom = useFocusScale(focused, 1.05);
    return (
      // The pill's place in the strip is the wrapper's (the Pressable sits
      // at 0 inside it); the wrapper carries the eased focus zoom too.
      <Animated.View
        collapsable={false}
        style={{transform: [{scale: zoom}]}}
        onLayout={e => {
          box.current = {x: e.nativeEvent.layout.x, w: e.nativeEvent.layout.width};
        }}>
        <Pressable
          ref={ref}
          accessibilityLabel={label}
          onFocus={() => {
            setFocused(true);
            onFocused?.(box.current.x, box.current.w);
          }}
          onBlur={() => setFocused(false)}
          onPress={onPress}
          style={[
            styles.pill,
            // A fixed height, the label centred in it: the selected pill's
            // bigger bold type made it taller and its label sat lower.
            {paddingHorizontal: 12 * k, height: 12 * k * 1.35 + 12 * k, borderRadius: 28 * k, borderWidth: 1.5 * k},
            selected ? styles.pillSelected : null,
          ]}>
          {selected ? null : (
            <FocusTint
              on={focused}
              inset={1.5 * k}
              style={[styles.pillFocused, {borderRadius: 28 * k, borderWidth: 1.5 * k}]}
            />
          )}
          <Text
            style={[
              styles.pillText,
              {fontSize: 12 * k, lineHeight: 12 * k * 1.35},
              (selected || focused) && styles.textOn,
              selected && styles.pillTextSelected,
            ]}
            numberOfLines={1}>
            {label}
          </Text>
        </Pressable>
      </Animated.View>
    );
  }),
);

interface EpisodeApi {
  focus: (index: number) => void;
  blur: () => void;
  press: (index: number) => void;
  setRef: (index: number, v: View | null) => void;
}

const EpisodeRow = memo(
  forwardRef<
    View,
    {
      ep: EpisodeInfo;
      height: number;
      s: number;
      /** The height the text is sized for (≤ height). */
      textH: number;
      index: number;
      /** Where the row sits in the window: only the window's rows mount. */
      top: number;
      /** Same object on every render (see epApi): a step redraws no row. */
      api: EpisodeApi;
    }
  >(
    // The rows around the window stay drawn: the window glides over them and
    // its clip cuts the ones at its edges, so the row leaving is seen going.
    function EpisodeRow({ep, height, textH, s, index, top, api}, ref) {
      const [focused, setFocused] = useState(false);
      const onFocus = () => api.focus(index);
      const onBlur = () => api.blur();
      const onPress = () => api.press(index);
      const n = ep.episodeNumber > 0 ? ep.episodeNumber : null;
      // This episode's own language versions, when the plugin says.
      const badges = languageBadges(ep.extra?.lang);
      const kind = episodeKindLabel(ep.extra?.filler);
      const avail = Math.max(12, textH - 18);
      const titleFs = Math.min(28 * s, avail * 0.52);
      const numFs = Math.min(38 * s, avail * 0.7);
      return (
        <Pressable
          ref={ref}
          accessibilityLabel={ep.title || `Episodio ${n ?? ''}`}
          onFocus={() => {
            setFocused(true);
            onFocus();
          }}
          onBlur={() => {
            setFocused(false);
            onBlur();
          }}
          onPress={onPress}
          style={[styles.ep, {top: top, height: height - 6}, rowGap.ep]}>
          <FocusTint on={focused} inset={px(2)} style={styles.epFocused} />
          <Text
            style={[
              styles.epNum,
              {width: 72 * s, fontSize: n !== null && n >= 100 ? numFs * 0.65 : numFs},
              focused && styles.textOn,
            ]}>
            {n ?? '—'}
          </Text>
          <View style={styles.epBody}>
            {ep.title ? (
              <Text style={[styles.epTitle, {fontSize: titleFs}, focused && styles.textOn]} numberOfLines={1}>
                {ep.title}
              </Text>
            ) : null}
            {/* Duration, then the start of the plot on the same line
                (episode_tile_row.dart): the row is wide and was empty past
                the title. */}
            {ep.duration > 0 || ep.plot || kind ? (
              <Text style={[styles.epDur, {fontSize: Math.min(17 * s, avail * 0.32)}]} numberOfLines={1}>
                <MetaWithKind
                  parts={[ep.duration > 0 ? `${ep.duration} min` : '', ep.plot.replace(/\n/g, ' ').trim()]}
                  kind={kind}
                  at={ep.duration > 0 ? 1 : 0}
                />
              </Text>
            ) : null}
          </View>
          {badges.map((badge, i) => (
            <Text
              key={badge.label}
              style={[
                styles.epLang,
                {backgroundColor: badge.color, fontSize: Math.min(17 * s, avail * 0.32), marginLeft: (i ? 4 : 8) * s},
              ]}>
              {badge.label}
            </Text>
          ))}
          <Icon
            name="chevronRight"
            size={Math.min(30, titleFs * 1.3)}
            color={focused ? colors.textHigh : colors.textLow}
          />
        </Pressable>
      );
    },
  ),
);

// related_popup.dart _InfoChip: plain icon + text, white 54%, 1080p sizes.
function InfoChip({icon, text}: {icon: ChipIcon; text: string; s?: number}) {
  return (
    <View style={styles.infoChip}>
      <Icon name={icon} size={px(18)} color="rgba(255,255,255,0.54)" />
      <Text style={styles.infoChipText}>{text}</Text>
    </View>
  );
}

type ChipIcon = 'schedule' | 'tv' | 'refresh' | 'check' | 'close' | 'pause' | 'calendar';

// _statusIcon: in corso, concluso, cancellato, in pausa, non ancora uscito.
function statusIcon(st: string): ChipIcon {
  switch (st) {
    case 'Returning Series':
    case 'RELEASING':
    case 'Continuing':
    case 'In Production':
      return 'refresh';
    case 'Ended':
    case 'FINISHED':
      return 'check';
    case 'Canceled':
    case 'CANCELLED':
      return 'close';
    case 'HIATUS':
      return 'pause';
    case 'NOT_YET_RELEASED':
      return 'calendar';
  }
  return 'schedule';
}

// _SeasonRatingRow: ★ rating, the season's air date, the content rating —
// no year: with no air date the row just has less in it.
function SeasonRatingRow({rating, airDate, contentRating}: {rating: number; airDate: string; contentRating: string}) {
  const date = airDate ? fmtAirDate(airDate) : '';
  if (!(rating > 0) && !date && !contentRating) {
    return null;
  }
  return (
    <View style={styles.ratingRow}>
      {rating > 0 ? (
        <View style={styles.ratingItem}>
          <Icon name="star" size={px(20)} color="#FFD700" />
          <Text style={styles.ratingText}>{rating.toFixed(1)}</Text>
        </View>
      ) : null}
      {date ? <Text style={styles.airDate}>{date}</Text> : null}
      {contentRating ? (
        <View style={styles.crBadge}>
          <Text style={styles.crText}>{contentRating}</Text>
        </View>
      ) : null}
    </View>
  );
}

export function SeriesLayout({
  pluginId,
  item,
  series,
  seasons,
  L,
  cw,
  onPlay,
  refocus,
  covered,
  canDownload,
  onBack,
  onOpenRelated,
  relatedRefocus,
  details,
  onToast,
}: {
  pluginId: string;
  item: CatalogItem;
  series: SeriesDetails | undefined;
  seasons: SeasonInfo[];
  L: HomeLayout;
  cw: ContinueWatchingItem[];
  onPlay: (req: PlayRequest) => void;
  refocus: number;
  /** The player is open on top of this page. */
  covered: boolean;
  /** The plugin can prepare server-side downloads. */
  canDownload: boolean;
  onBack: () => void;
  onOpenRelated: (card: CardModel) => void;
  /** Bumped when the related-title popup closes. */
  relatedRefocus: number;
  /** The GetDetails answer (what a La mia lista entry keeps). */
  details: DetailsResponse | null;
  onToast: (text: string) => void;
}) {
  const {W, H} = L;
  // u: 1080p pixels; k: one unit of pileus-player's 540-tall TV canvas;
  // s: contentScale (floor 0.7 on this page), once hasRelated is known.
  const u = H / 1080;
  const k = H / 540;
  const keplerBack = useKeplerBackHandler();
  const myListSupported = useMyList().supported;
  // Where this series was left, for the page remounted under the stack.
  const resumeIdx = lastSeasonIdx.get(key(pluginId, item.id)) ?? 0;
  const [seasonIdx, setSeasonIdx] = useState(resumeIdx);
  const [episodes, setEpisodes] = useState<EpisodeInfo[]>([]);
  /** The season `episodes` belongs to: while another one loads, its rows are
   * still up and can be played. */
  const [listIdx, setListIdx] = useState(resumeIdx);
  const [loading, setLoading] = useState(false);
  /** The season on screen failed its Browse: not an empty season, retryable. */
  const [seasonError, setSeasonError] = useState(false);
  const [start, setStart] = useState(0);
  const [popup, setPopup] = useState<EpisodeInfo | null>(null);
  /** The list and season `popup` was opened from: the season on screen can
   * change behind it (a load that ends), what it plays must not. */
  const popupFrom = useRef<{episodes: EpisodeInfo[]; seasonIdx: number}>({episodes: [], seasonIdx: 0});
  const [plotOpen, setPlotOpen] = useState(false);
  const plotChip = useRef<View>(null);
  const closePlot = () => {
    setPlotOpen(false);
    // Back on the chip that opened it, not nowhere.
    focusSoon(() => plotChip.current);
  };
  const [download, setDownload] = useState<{ep: EpisodeInfo; sources: StreamSource[]} | null>(null);
  const [note, setNote] = useState('');
  const token = useRef(0);
  const epRefs = useRef(new Map<number, View>());
  const lastEp = useRef(0);
  // The popup, the player or a dialog over the page: their focus leftovers
  // must not move the window or the remembered episode.
  const gate = useFocusGate(covered || !!popup || !!download || plotOpen);

  const loadSeason = useCallback(
    async (idx: number) => {
      const season = seasons[idx];
      if (!season) {
        return;
      }
      // Where this page stands: a remount under the stack opens here, not on 1.
      lastSeasonIdx.set(key(pluginId, item.id), idx);
      remember(lastSeasonIdx);
      const known = seasonCache.get(key(pluginId, season.directoryId));
      if (known) {
        // This press supersedes any season still in flight: without the bump
        // its answer lands on top of the list served here.
        ++token.current;
        setLoading(false);
        setSeasonError(false);
        setSeasonIdx(idx);
        setListIdx(idx);
        setEpisodes(known);
        setStart(0);
        focusSoon(() => epRefs.current.get(0));
        return;
      }
      const id = ++token.current;
      setSeasonIdx(idx);
      setLoading(true);
      setSeasonError(false);
      try {
        const r = await browseAll(pluginId, season.directoryId);
        if (id !== token.current) {
          return;
        }
        const eps = r.episodes.length
          ? r.episodes
          : r.items.map(e => ({
              id: e.id,
              title: e.title,
              episodeNumber: e.episodeNumber,
              seasonNumber: e.seasonNumber,
              thumbnailUrl: '',
              airDate: '',
              duration: 0,
              vote: 0,
              plot: '',
              showId: '',
              parentId: '',
              extra: e.extra ?? {},
              episodeNumbering: EpisodeNumbering.EPISODE_NUMBERING_UNSPECIFIED,
            }));
        // A season cut by a failed page is read again next time.
        if (!r.hasMore) {
          seasonCache.set(key(pluginId, season.directoryId), eps);
          remember(seasonCache);
        }
        setListIdx(idx);
        setEpisodes(eps);
        setStart(0);
        focusSoon(() => epRefs.current.get(0));
      } catch {
        // The rows of the season shown before go: under the pill of this one
        // they would pass for its episodes. The notice below says what happened,
        // instead of "no episodes".
        if (id === token.current) {
          setListIdx(idx);
          setEpisodes([]);
          setStart(0);
          setSeasonError(true);
        }
      } finally {
        if (id === token.current) {
          setLoading(false);
        }
      }
    },
    [pluginId, item.id, seasons],
  );

  useEffect(() => {
    loadSeason(lastSeasonIdx.get(key(pluginId, item.id)) ?? 0);
  }, [loadSeason, pluginId, item.id]);

  // Back from the player: focus returns to the episode that was played.
  useEffect(() => {
    if (refocus) {
      return focusSoon(() => epRefs.current.get(lastEp.current));
    }
  }, [refocus]);

  // The popup's Back closes it (this listener is the newest one).
  useEffect(() => {
    if (!popup) {
      return;
    }
    const sub = keplerBack.addEventListener('hardwareBackPress', () => {
      setPopup(null);
      focusSoon(() => epRefs.current.get(lastEp.current));
      return true;
    });
    return () => sub.remove();
  }, [popup, keplerBack]);

  const lists = useMemo(() => relatedLists(item.extra), [item.extra]);
  const hasRelated = lists.related.length + lists.similar.length > 0;

  // Into related/similar from the episodes (series_page_layout _moveEpisode):
  // ↓ off the last episode, or → from any. The native engine never got
  // there: the episodes past the 5-row window are still laid out below it,
  // over the footer, so ↓ always found one of them first.
  const [enterRelated, setEnterRelated] = useState(0);
  const inChips = useRef(false);
  const onChipFocus = (f: boolean) => {
    inChips.current = f;
  };
  const inEpisodes = useRef(false);
  const epFocusAt = useRef(0);
  // What the rows do, read through a ref so every row gets the same object
  // on every render: a step re-renders the list header, not 5…100 rows
  // (the held ↓ fell behind and skipped episodes when every row redrew).
  const epLive = useRef({episodes, listIdx, gate});
  epLive.current = {episodes, listIdx, gate};
  const [epApi] = useState<EpisodeApi>(() => ({
    focus: i => {
      inEpisodes.current = true;
      epFocusAt.current = Date.now();
      if (epLive.current.gate()) {
        return;
      }
      lastEp.current = i;
      setStart(st => episodeWindow(st, i, PAGE, epLive.current.episodes.length));
    },
    blur: () => {
      inEpisodes.current = false;
    },
    press: i => {
      const ep = epLive.current.episodes[i];
      if (ep) {
        popupFrom.current = {episodes: epLive.current.episodes, seasonIdx: epLive.current.listIdx};
        setPopup(ep);
      }
    },
    setRef: (i, v) => {
      if (v) {
        epRefs.current.set(i, v);
      } else {
        epRefs.current.delete(i);
      }
    },
  }));
  const refSetters = useRef(new Map<number, (v: View | null) => void>());
  const epRefSetters = (i: number) => {
    let f = refSetters.current.get(i);
    if (!f) {
      f = (v: View | null) => epApi.setRef(i, v);
      refSetters.current.set(i, f);
    }
    return f;
  };
  // One press handler per season, made once: a fresh closure on every render
  // defeated the memo() on the pill and redrew the whole strip per step.
  const loadLive = useRef(loadSeason);
  loadLive.current = loadSeason;
  const pillPressers = useRef(new Map<number, () => void>());
  const pillPress = (i: number) => {
    let f = pillPressers.current.get(i);
    if (!f) {
      f = () => loadLive.current(i);
      pillPressers.current.set(i, f);
    }
    return f;
  };
  // ↑ out of the related row, back to the episode: the same closure on every
  // render, so the memo() on the row holds while the window moves.
  const exitUp = useCallback(() => focusSoon(() => epRefs.current.get(lastEp.current)), []);
  const lastVertical = useRef({at: 0, repeat: false});
  // The handler read through a ref, as epApi is: kepler re-subscribes its
  // native listener whenever the handler identity changes, and a step of the
  // window was re-registering it three times over.
  const tvLive = useRef<TVHandler>(() => {});
  const [tvApi] = useState<TVHandler>(() => (evt: TVEvent) => tvLive.current(evt));
  tvLive.current = evt => {
    // ↓ from "La mia lista" / "Trailer" goes to the related row below (as on
    // Android TV), not back into the episodes beside them.
    if (hasRelated && inChips.current && evt.eventType === 'down' && evt.eventKeyAction !== 1 && !gate()) {
      setEnterRelated(t => t + 1);
      return;
    }
    if (evt.eventType === 'down' || evt.eventType === 'up') {
      // A held ↓ repeats every ~200 ms: those repeats scroll the list but
      // stop on its last episode instead of running on into the row below.
      const now = Date.now();
      const repeat = evt.eventKeyAction !== 1 && now - lastVertical.current.at < HOLD_REPEAT_MS;
      lastVertical.current = {at: evt.eventKeyAction === 1 ? 0 : now, repeat};
    }
    if (!hasRelated || !inEpisodes.current || gate() || evt.eventKeyAction === 1) {
      return;
    }
    // The press that just moved focus onto this episode isn't another one.
    if (Date.now() - epFocusAt.current < ENTRY_KEY_MS) {
      return;
    }
    if (
      evt.eventType === 'right' ||
      (evt.eventType === 'down' && lastEp.current === episodes.length - 1 && !lastVertical.current.repeat)
    ) {
      setEnterRelated(t => t + 1);
    }
  };
  useTVEventHandler(tvApi);
  const sd = series;
  const season = seasons[seasonIdx];
  const poster = season?.posterUrl || item.posterUrl;
  const fanart = sd?.fanartUrl || item.extra?.fanart_url || item.posterUrl;
  const plot = season?.overview || sd?.plot || '';
  // An anime's status and runtime come with the item (AnimeMetaRow).
  const status = item.extra?.status || sd?.status || '';
  const runtime = item.extra?.runtime || sd?.episodeRuntime || '';
  const facts = infoFacts({
    cast: sd?.cast,
    creators: sd?.creators,
    genres: sd?.genres,
    network: sd?.network,
    status: fmtStatus(status),
    runtime,
    contentRating: item.extra?.content_rating || sd?.contentRating,
    year: sd?.year || item.year,
  });
  const hasCast = facts.some(f => f.label === 'Cast');

  const s = contentScale(H, hasRelated, 0.7);
  const hPad = W * catalogHPadRatio;
  // EdgeInsets.fromLTRB(40, 24, 40, 0) around the back button.
  const topBarH = 24 * k + 48 * u;
  const h = H - topBarH;
  const footerH = hasRelated ? Math.min(h * 0.4, h * 0.5) : 0;
  const mainH = h - footerH;
  const posterBase = W * detailsPosterWRatio;
  const posterW = hasRelated ? posterBase : Math.min(posterBase * 1.3, Math.max(posterBase, mainH / 1.5));
  // page.dart: the pills row (season_pill.dart's own sizes, with headroom
  // for the selected pill's bigger type) and the episode header row.
  const pillsH = (12 + 12 * 1.35) * k + 8;
  // The focused season pill always whole on screen, with a bit of the next
  // one showing. Vega's scroller follows focus on its own; the Samsung
  // browser's didn't, and the last pill stayed cut off at the right edge.
  const pillsScroll = useRef<ScrollView>(null);
  const pillsView = useRef({x: 0, w: 0});
  const showPill = useCallback(
    (x: number, w: number) => {
      const v = pillsView.current;
      const peek = 24 * k;
      let to = v.x;
      if (x + w + peek > v.x + v.w) {
        to = x + w + peek - v.w;
      } else if (x - peek < v.x) {
        to = x - peek;
      }
      to = Math.max(0, to);
      if (v.w > 0 && to !== v.x) {
        v.x = to;
        pillsScroll.current?.scrollTo({x: to, animated: motionOn('pillsScroll')});
      }
    },
    [k],
  );
  const pillsBlockH = seasons.length > 1 ? pillsH + 10 * k : 0;
  const headerH = (22 + 8) * k;
  const avail = Math.max(0, mainH - (h * detailsVPadRatio + 16 * k) - pillsBlockH - headerH);
  // tileHFit: avail over five rows, at most h·100/1080, at least 40 units.
  // Whole pixels: the window slides by tileH per row, so each row must take
  // exactly that (fractional heights crept a little further every step).
  const tileMax = h * detailsEpisodeTileHRatio;
  const tileH = Math.round(Math.max(Math.min(tileMax, 40 * k), Math.min(tileMax, avail / PAGE)));
  // The rows' text is sized as if the season pills were there: a series
  // without seasons gets taller rows (more room), not bigger titles.
  const availWithPills = seasons.length > 1 ? avail : Math.max(0, avail - (pillsH + 10 * k));
  const textH = Math.min(
    tileH,
    Math.round(Math.max(Math.min(tileMax, 40 * k), Math.min(tileMax, availWithPills / PAGE))),
  );
  const winEnd = Math.min(start + PAGE, episodes.length);
  // Only these rows mount: the window plus BUFFER on each side.
  const winStart = Math.max(0, start - BUFFER);
  // The list glides to the window (eased, native driver); a held ↓ keeps
  // retargeting it, so the motion stays continuous instead of hopping.
  const glide = useRef(new Animated.Value(0)).current;
  const glideTo = -start * tileH;
  useEffect(() => {
    if (!motionOn('episodeGlide')) {
      glide.setValue(glideTo);
      return;
    }
    const a = Animated.timing(glide, {
      toValue: glideTo,
      duration: 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    a.start();
    return () => a.stop();
  }, [glide, glideTo]);
  const downloadMeta = (ep: EpisodeInfo): DownloadMeta => ({
    mediaId: ep.id,
    parentId: item.id,
    title: ep.title || `Episodio ${ep.episodeNumber}`,
    seriesTitle: item.title,
    poster: ep.thumbnailUrl || item.extra?.cover_url || poster,
    seasonNumber: ep.seasonNumber || season?.number || 0,
    episodeNumber: ep.episodeNumber,
  });

  const seasonText = season ? seasonLabel(seasons, seasonIdx) : '';

  return (
    <View style={styles.root}>
      <Backdrop url={fanart} W={W} shade="seriesShade" />
      <View style={{paddingHorizontal: 40 * k, paddingTop: 24 * k, height: topBarH}}>
        <BackButton s={u} onPress={onBack} />
      </View>
      <View style={[styles.main, {height: mainH, paddingHorizontal: hPad, paddingTop: H * detailsVPadRatio}]}>
        <Poster url={poster} title={item.title} width={posterW} />
        <View style={{width: W * detailsInfoWRatio, marginLeft: W * detailsGapRatio}}>
          <Text style={[styles.title, {fontSize: 38 * s, lineHeight: 42 * s}]} numberOfLines={2}>
            {item.title}
          </Text>
          {season ? (
            <Text style={[styles.seasonLine, {fontSize: 18 * s, marginTop: 6 * s}]} numberOfLines={1}>
              {episodes.length ? `${seasonText}  ·  ${episodes.length} ep.` : seasonText}
            </Text>
          ) : null}
          <View style={{marginTop: 6 * s}}>
            <SeasonRatingRow
              rating={item.rating}
              airDate={season?.airDate ?? ''}
              contentRating={item.extra?.content_rating || sd?.contentRating || ''}
            />
          </View>
          {sd?.genres?.length ? (
            <View style={{marginTop: 8 * s}}>
              <GenreChips genres={sd.genres} s={s} max={3} />
            </View>
          ) : null}
          {runtime || sd?.network || status ? (
            // SizedBox(8 * s) after the genres, then (6 * s) before the chips.
            <View style={[styles.chips, {marginTop: (sd?.genres?.length ? 14 : 6) * s}]}>
              {runtime ? <InfoChip icon="schedule" text={runtime} s={s} /> : null}
              {sd?.network ? <InfoChip icon="tv" text={sd.network} s={s} /> : null}
              {status ? <InfoChip icon={statusIcon(status)} text={fmtStatus(status)} s={s} /> : null}
            </View>
          ) : null}
          {/* Creators and the first names of the cast, as the film page's
              "Regia" / cast lines: the series page had none. */}
          {sd?.creators?.length ? (
            <Text style={[styles.credits, {fontSize: 15 * s, marginTop: 8 * s}]} numberOfLines={1}>
              Ideata da: {sd.creators.slice(0, 3).join(', ')}
            </Text>
          ) : null}
          {sd?.cast?.length ? (
            <Text style={[styles.castLine, {fontSize: 14 * s, marginTop: 4 * s}]} numberOfLines={1}>
              {sd.cast.slice(0, 5).join('  ·  ')}
            </Text>
          ) : null}
          {/* series_page_layout: "La mia lista" / "Trailer" above the plot,
              reached with ← from the episodes. */}
          {myListSupported || sd?.trailerUrl || plot ? (
            <TVFocusGuideView style={[styles.chips, {marginTop: 10 * s, gap: 10 * s}]} trapFocusDown>
              <MyListChip
                s={s}
                pluginId={pluginId}
                item={item}
                details={details}
                mediaType="series"
                onToast={onToast}
                onFocusChange={onChipFocus}
              />
              <TrailerChip s={s} url={sd?.trailerUrl ?? ''} onToast={onToast} onFocusChange={onChipFocus} />
              {plot || facts.length ? (
                <PlotChip
                  ref={plotChip}
                  s={s}
                  withCast={hasCast}
                  onPress={() => setPlotOpen(true)}
                  onFocusChange={onChipFocus}
                />
              ) : null}
            </TVFocusGuideView>
          ) : null}
          {plot ? (
            <Text
              style={[styles.plot, {fontSize: 16 * s, lineHeight: 16 * s * 1.55, marginTop: 10 * s}]}
              numberOfLines={hasRelated ? 5 : 10}>
              {plot}
            </Text>
          ) : null}
        </View>
        <View style={[styles.right, {marginLeft: W * detailsGapRatio}]}>
          {seasons.length > 1 ? (
            <ScrollView
              ref={pillsScroll}
              horizontal
              showsHorizontalScrollIndicator={false}
              scrollEventThrottle={100}
              onLayout={e => {
                pillsView.current.w = e.nativeEvent.layout.width;
              }}
              onScroll={e => {
                pillsView.current.x = e.nativeEvent.contentOffset.x;
              }}
              style={{height: pillsH, flexGrow: 0, width: '100%'}}>
              <View style={styles.pills}>
                {seasons.map((_, i) => (
                  <SeasonPill
                    key={i}
                    label={seasonLabel(seasons, i)}
                    selected={i === seasonIdx}
                    k={k}
                    onPress={pillPress(i)}
                    onFocused={showPill}
                  />
                ))}
              </View>
            </ScrollView>
          ) : null}
          <View style={[styles.epHeader, {height: headerH}]}>
            <View style={styles.tick} />
            <Text style={styles.epHeaderText}>{seasons.length === 1 ? seasonLabel(seasons, 0) : 'Episodi'}</Text>
            {episodes.length > PAGE ? (
              <Text style={styles.epCount}>
                {start + 1}–{winEnd} / {episodes.length}
              </Text>
            ) : null}
            {loading ? <Spinner size="small" /> : null}
          </View>
          {/* ↓/→ out of the episodes are handled above (enterRelated). */}
          <TVFocusGuideView
            style={[styles.window, {height: tileH * PAGE}, loading && styles.dim]}
            trapFocusDown={hasRelated}
            trapFocusRight={hasRelated}>
            {episodes.length ? (
              <Animated.View collapsable={false} style={{transform: [{translateY: glide}]}}>
                {episodes.slice(winStart, winEnd + BUFFER).map((ep, k) => (
                  <EpisodeRow
                    key={ep.id || winStart + k}
                    ref={epRefSetters(winStart + k)}
                    index={winStart + k}
                    api={epApi}
                    ep={ep}
                    height={tileH}
                    textH={textH}
                    s={s}
                    top={(winStart + k) * tileH}
                  />
                ))}
              </Animated.View>
            ) : !loading && !seasonError ? (
              <Text style={[styles.low, {fontSize: 16 * s}]}>Nessun episodio disponibile.</Text>
            ) : null}
            {/* A season that failed to load is not a season without episodes:
                it says so, and "Riprova" reads it again (nothing else on the
                page would — the load runs on `seasons` changing). */}
            {seasonError && !loading ? (
              <View style={styles.errBar}>
                <Text style={[styles.errText, {fontSize: 16 * s}]}>Episodi non disponibili.</Text>
                <FocusButton label="Riprova" onPress={() => loadSeason(seasonIdx)} style={styles.errButton} />
              </View>
            ) : null}
          </TVFocusGuideView>
        </View>
      </View>
      {hasRelated ? (
        <View style={{height: footerH}}>
          <RelatedRow
            covered={covered || !!popup || !!download || plotOpen}
            pluginId={pluginId}
            lists={lists}
            L={L}
            height={footerH}
            hPad={hPad}
            onOpen={onOpenRelated}
            refocus={relatedRefocus + enterRelated}
            onExitUp={episodes.length ? exitUp : undefined}
          />
        </View>
      ) : null}
      <Presence>
        {popup ? (
          <EpisodePopup
            ctx={{
              pluginId,
              seriesId: item.id,
              seriesTitle: item.title,
              seriesPoster: poster,
              seriesCover: item.extra?.cover_url ?? '',
              seriesRating: item.rating,
              seriesYear: item.year,
              seriesGenres: sd?.genres ?? [],
            }}
            episode={popup}
            W={W}
            H={H}
            cw={cw}
            onDownload={
              canDownload
                ? sources => {
                    setDownload({ep: popup, sources});
                    setPopup(null);
                  }
                : undefined
            }
            onPlay={(streamId, sourceLabel, startAt, sources) => {
              const ep = popup;
              const from = popupFrom.current;
              const epSeason = seasons[from.seasonIdx];
              setPopup(null);
              onPlay(
                emptyRequest({
                  pluginId,
                  streamId,
                  sourceLabel,
                  parentId: item.id,
                  title: ep.title || (ep.episodeNumber > 0 ? `Episodio ${ep.episodeNumber}` : item.title),
                  showTitle: item.title,
                  // posterForEpisode: the still, then the series cover/poster.
                  poster: ep.thumbnailUrl || item.extra?.cover_url || poster,
                  plot: sd?.plot ?? '',
                  genres: sd?.genres ?? [],
                  rating: item.rating,
                  year: item.year,
                  seasonNumber: ep.seasonNumber || epSeason?.number || 0,
                  episodeNumber: ep.episodeNumber,
                  startAt,
                  sources,
                  nav: {
                    episodes: from.episodes.map(e => ({
                      id: e.id,
                      title: e.title,
                      thumb: e.thumbnailUrl,
                      episodeNumber: e.episodeNumber,
                      seasonNumber: e.seasonNumber || epSeason?.number || 0,
                      kind: episodeKindLabel(e.extra?.filler),
                    })),
                    index: Math.max(0, from.episodes.indexOf(ep)),
                    seasonIds: seasons.map(x => x.directoryId),
                    seasonIndex: from.seasonIdx,
                    seriesPoster: item.extra?.cover_url || poster,
                  },
                }),
              );
            }}
            onClose={() => {
              setPopup(null);
              focusSoon(() => epRefs.current.get(lastEp.current));
            }}
          />
        ) : null}
      </Presence>
      <Presence>
        {plotOpen ? <PlotDialog title={item.title} text={plot} facts={facts} onClose={closePlot} /> : null}
      </Presence>
      {download ? (
        <DownloadDialog
          pluginId={pluginId}
          sources={download.sources}
          meta={downloadMeta(download.ep)}
          batch={batchGroups(episodes.map(downloadMeta), episodes.indexOf(download.ep))}
          onClose={msg => {
            setDownload(null);
            setNote(msg ?? '');
            focusSoon(() => epRefs.current.get(lastEp.current));
          }}
        />
      ) : null}
      {note ? (
        <View style={styles.noteBar} pointerEvents="none">
          <Text style={[styles.noteText, {fontSize: 16 * s}]}>{note}</Text>
        </View>
      ) : null}
    </View>
  );
}

// Unscaled on purpose: it adds up with `height - 6` to exactly tileH.
const rowGap = StyleSheet.create({ep: {marginVertical: 3}});

const styles = scaledStyles({
  root: {...StyleSheet.absoluteFillObject, backgroundColor: '#000'},
  main: {flexDirection: 'row'},
  right: {flex: 1},
  title: {color: colors.textHigh, fontWeight: '800', letterSpacing: -0.5},
  seasonLine: {color: colors.primary, fontWeight: '600'},
  low: {color: colors.textLow},
  // The failed season's notice, at the bottom of the empty episode window.
  errBar: {position: 'absolute', bottom: 0, left: 0, right: 0, alignItems: 'center', gap: 10, paddingBottom: 8},
  errText: {color: colors.textLow},
  // Smaller than the screen-level "Riprova": it sits inside the episode window.
  errButton: {minWidth: 0, height: 44, paddingHorizontal: 24, borderRadius: 22},
  chips: {flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 10},
  infoChip: {flexDirection: 'row', alignItems: 'center', gap: 5},
  infoChipText: {color: 'rgba(255,255,255,0.54)', fontSize: 16},
  ratingRow: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 24, rowGap: 12},
  ratingItem: {flexDirection: 'row', alignItems: 'center', gap: 4},
  // 13 was the smallest text on the page, under the genre chips: a TV is
  // read from a few metres, metadata stays at 18–20 (1080p).
  ratingText: {color: colors.textMid, fontSize: 19, fontWeight: '600'},
  airDate: {color: 'rgba(255,255,255,0.54)', fontSize: 19},
  crBadge: {paddingHorizontal: 14, paddingVertical: 4, borderWidth: 2, borderColor: colors.textLow, borderRadius: 8},
  crText: {color: 'rgba(255,255,255,0.54)', fontSize: 15, fontWeight: '600', letterSpacing: 1},
  plot: {color: 'rgba(255,255,255,0.63)'},
  epLang: {
    color: '#fff',
    fontWeight: '700',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    overflow: 'hidden',
  },
  credits: {color: colors.textMid},
  castLine: {color: colors.textLow},
  // Room for the focus zoom (1.08) above, below and at the ends: the
  // strip's scroll view clips.
  pills: {flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 10},
  pill: {
    borderColor: 'rgba(242,242,240,0.30)',
    backgroundColor: 'rgba(26,26,46,0.85)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Same border width as the others (the fill hides it): at 0 the selected
  // pill stood shorter than the rest.
  pillSelected: {backgroundColor: colors.primary, borderColor: colors.primary},
  pillFocused: {borderColor: colors.primary, backgroundColor: 'rgba(124,106,247,0.30)'},
  pillText: {color: colors.textMid, fontWeight: '500'},
  pillTextSelected: {fontWeight: '700'},
  textOn: {color: colors.textHigh},
  epHeader: {flexDirection: 'row', alignItems: 'center', gap: 10},
  // page.dart: a 3×22-unit tick, 10 units before the label (×2 here).
  tick: {width: 6, height: 44, borderRadius: 4, backgroundColor: colors.primary, marginRight: 10},
  epHeaderText: {color: colors.textHigh, fontWeight: '700', fontSize: 20},
  epCount: {color: colors.textLow, fontSize: 15, marginLeft: 2},
  window: {overflow: 'hidden'},
  dim: {opacity: 0.45},
  ep: {
    // Absolute at its own index: mounting the row that comes in next must not
    // shift the ones the glide is animating.
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  epFocused: {borderRadius: 10, borderWidth: 2, borderColor: colors.primary, backgroundColor: 'rgba(124,106,247,0.13)'},
  epNum: {color: colors.textLow, fontWeight: '700'},
  epBody: {flex: 1, marginLeft: 12, justifyContent: 'center'},
  epTitle: {color: 'rgba(242,242,240,0.85)', fontWeight: '600'},
  noteBar: {
    position: 'absolute',
    bottom: 40,
    alignSelf: 'center',
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: colors.surface2,
  },
  noteText: {color: colors.textHigh},
  epDur: {color: 'rgba(255,255,255,0.54)', marginTop: 2},
});
