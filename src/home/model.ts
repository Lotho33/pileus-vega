// View models for the home: catalog items and continue-watching rows both
// feed the same hero + carousel widgets, so they're normalized here
// (the Flutter app does the same with its SDUI CardData).

import {itemSubtitle} from '../audio/track';
import {LangBadge, languageBadges} from '../core/language';
import {fullCoverUrl, isAudioPlugin, isAudioType} from '../core/covers';
import {cardBadgeLabel, catalogItemBadge} from '../core/ranking';
import {isLiveNow, liveStartAt, liveWhenShort} from '../details/live';
import type {CatalogDef, CatalogItem, ContinueWatchingItem, LogoMeta} from '../gen/media';
import {EpisodeNumbering} from '../gen/media';
import type {LogoPicture} from '../core/logoHalo';
import type {EpisodeNav} from '../player/episodes';

export interface HeroItem {
  key: string;
  /** Set by a ←/→ move: the text dissolves in (not on ↑/↓, where the row
   *  is being built at the same time and the fade stuttered). */
  metaFade?: boolean;
  title: string;
  logo: string;
  /** The logo's measurements (halo, proportions); absent until measured. */
  logoMeta?: LogoMeta;
  /** What `background` is to `logoMeta` (core/logoHalo.ts); absent on live cards: the older halo. */
  logoPicture?: LogoPicture;
  year: number;
  rating: number;
  genres: string[];
  plot: string;
  background: string;
  /** `background` is a square cover (music, podcasts): shown whole, at its size. */
  square?: boolean;
}

/** What pressing a card opens (openCatalogItem in pileus-player). */
export interface OpenTarget {
  pluginId: string;
  mediaId: string;
  mediaType: string;
  isDir: boolean;
  title: string;
  /** The catalog item itself (the live popup reads its extra). */
  item?: CatalogItem;
  /** Continue Watching entry: pressing the card resumes it. */
  cw?: ContinueWatchingItem;
  /**
   * Which page the details stack shows: the details page (default), a
   * folder's contents (browse_screen.dart) or a single episode
   * (episode_detail_screen.dart).
   */
  view?: 'details' | 'browse' | 'episode';
  /** Episode page: the show's name. */
  showTitle?: string;
  /** Episode page: the episode list around it (previous/next, batch download). */
  nav?: EpisodeNav;
  /** Episode page: the source label to prefer (same language as before). */
  sourceLabel?: string;
}

export interface CardModel {
  key: string;
  open: OpenTarget;
  title: string;
  image: string;
  /** The picture is a square cover: a poster card shows it whole, the title under it. */
  square?: boolean;
  /** Second line under a landscape card's title (CW: "Serie · S2 · E5"). */
  overline: string;
  /** What a square cover is and who is behind it ("Brano · Artista"), under its title. */
  by?: string;
  /** 0..1, CW only. */
  progress: number;
  progressLabel: string;
  badge: string;
  /** Not on air yet: when it starts ("Oggi 20:45"), top-right on live cards. */
  when?: string;
  /** extra.sport_cat: the live card's accent colour. */
  sport?: string;
  /** Language pills (up to 5), stacked top-right on poster cards (extra.lang/subs). */
  langs?: LangBadge[];
  /** Related cards: "Sequel", "Prequel"… as a small pill top-left (related_carousel.dart). */
  rel?: string;
  /** Film/OVA/ONA/Special/Music/Short pill, top-left on poster cards. */
  subtype?: string;
  /** "Novità" / "Nuovo episodio" (the item's badge): a strip at the bottom of poster cards. */
  flag?: string;
  /** Top 10 rows: the number beside the card. */
  rank?: number;
  hero: HeroItem;
}

/** poster_card.dart _subtypeBadge: extra.subtype as its pill label. */
export function subtypeLabel(subtype: string | undefined): string {
  switch (subtype) {
    case 'movie':
      return 'Film';
    case 'ova':
      return 'OVA';
    case 'ona':
      return 'ONA';
    case 'special':
      return 'Special';
    case 'music':
      return 'Music';
    case 'tv-short':
      return 'Short';
    default:
      return '';
  }
}

/** 'live': a home row of a live catalog (live_row.dart / live_card.dart). */
export type CardVariant = 'poster' | 'landscape' | 'live';

/**
 * Search results that are mostly live events show as 16:9 cards, like the
 * home's live rows (search_screen.dart's live layout).
 */
export function searchVariant(items: CatalogItem[]): CardVariant {
  const live = items.filter(i => i.mediaType === 'live').length;
  return live * 2 > items.length ? 'landscape' : 'poster';
}

export function variantFor(def: CatalogDef): CardVariant {
  if (def.type === 'live') {
    return 'live';
  }
  return def.cardLayout === 'landscape' ? 'landscape' : 'poster';
}

function splitGenres(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map(g => g.trim())
    .filter(Boolean)
    .slice(0, 4);
}

// Same order as HomeHeroBackground._urlFor in pileus-player.
function heroBackground(i: CatalogItem): string {
  const e = i.extra ?? {};
  if (e.fanart_url) {
    return e.fanart_url;
  }
  if (e.catalog_bg_url) {
    return e.catalog_bg_url;
  }
  // Sport/live posters are usually low-res team logos.
  if (e.sport_cat) {
    return '';
  }
  return isAudioType(i.mediaType) ? fullCoverUrl(i.posterUrl) : i.posterUrl;
}

function whenShort(e: {[k: string]: string}): string {
  const at = liveStartAt(e);
  return at ? liveWhenShort(at) : '';
}

/**
 * [noHeroBackground]: the catalog's disable_hero_background — its cards
 * leave the home's full-bleed fanart empty (shell.dart _heroBackgroundDisabled).
 */
export function catalogCard(
  pluginId: string,
  i: CatalogItem,
  variant: CardVariant,
  noHeroBackground = false,
): CardModel {
  const e = i.extra ?? {};
  const liveNow = isLiveNow(e);
  const wide = variant !== 'poster';
  const audio = isAudioType(i.mediaType);
  const background = noHeroBackground ? '' : heroBackground(i);
  return {
    key: `${pluginId}:${i.id}`,
    open: {pluginId, mediaId: i.id, mediaType: i.mediaType, isDir: i.isDir, title: i.title, item: i},
    title: i.title,
    image: wide ? i.bannerUrl || i.posterUrl : i.posterUrl,
    square: audio && !wide,
    by: audio ? itemSubtitle(i, true) : undefined,
    overline: '',
    progress: 0,
    progressLabel: '',
    badge: liveNow ? 'LIVE' : '',
    when: !liveNow && wide ? whenShort(e) : '',
    sport: e.sport_cat ?? '',
    langs: variant === 'poster' ? languageBadges(e.lang, e.subs) : [],
    subtype: variant === 'poster' ? subtypeLabel(e.subtype) : '',
    flag: cardBadgeLabel(catalogItemBadge(i)),
    hero: {
      key: `${pluginId}:${i.id}`,
      title: i.title,
      logo: i.logoUrl,
      logoMeta: i.logoMeta,
      logoPicture: variant === 'live' || i.mediaType === 'live' ? undefined : background ? 'own' : 'none',
      year: i.year,
      rating: i.rating,
      genres: splitGenres(e.genres),
      plot: e.plot ?? '',
      background,
      square: audio && !e.fanart_url && !e.catalog_bg_url,
    },
  };
}

/**
 * [season] is just the block of 100 [episode] falls in, past the 100th
 * episode: an anime numbered straight through (animeunity's GROUP_SIZE), not
 * a season — Naruto's 350th reads "Ep. 350", not "S4 · E350".
 */
/**
 * Whether `episode` counts from the series' first episode, so `season` is no
 * season to show ("Ep. 350", not "S4 · E350"). The server says so
 * (EpisodeNumbering, mycelium 2.0.8+); one that doesn't (UNSPECIFIED) leaves
 * the old rule: past the 100th episode, a season equal to its block of 100
 * (animeunity's GROUP_SIZE) is that block, not a season.
 */
export function isAbsoluteEpisode(
  season: number,
  episode: number,
  numbering: EpisodeNumbering = EpisodeNumbering.EPISODE_NUMBERING_UNSPECIFIED,
): boolean {
  if (numbering === EpisodeNumbering.EPISODE_NUMBERING_ABSOLUTE) {
    return true;
  }
  if (numbering === EpisodeNumbering.EPISODE_NUMBERING_SEASONAL) {
    return false;
  }
  return episode > 100 && season === Math.floor((episode - 1) / 100) + 1;
}

export function episodeBadge(
  season: number,
  episode: number,
  numbering: EpisodeNumbering = EpisodeNumbering.EPISODE_NUMBERING_UNSPECIFIED,
): string {
  if (episode <= 0) {
    return '';
  }
  if (isAbsoluteEpisode(season, episode, numbering)) {
    return `Ep. ${episode}`;
  }
  if (season > 0 && episode > 0) {
    return `S${season} · E${episode}`;
  }
  return episode > 0 ? `E${episode}` : '';
}

function clock(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function remaining(secs: number): string {
  const m = Math.max(1, Math.round(secs / 60));
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const mm = m % 60;
    return mm ? `${h} h ${mm} min rimanenti` : `${h} h rimanenti`;
  }
  return `${m} min rimanenti`;
}

export function cwCard(i: ContinueWatchingItem): CardModel {
  // Episode title in `title`, show name in `navigation_context`.
  const show = i.navigationContext;
  const badge = episodeBadge(i.seasonNumber, i.episodeNumber, i.episodeNumbering);
  const showOverline = !!show && show.toLowerCase() !== i.title.toLowerCase();
  const overline = showOverline ? [show, badge].filter(Boolean).join(' · ') : badge;
  const progress = i.totalTime > 0 ? Math.min(1, i.progressTime / i.totalTime) : 0;
  return {
    key: `cw:${i.pluginId}:${i.mediaId}`,
    // Resumes playback (media_id is the stream id); the show's page is the
    // fallback target (parent_id is the series for episodes).
    open: {
      pluginId: i.pluginId,
      mediaId: i.parentId || i.mediaId,
      mediaType: i.parentId ? 'series' : '',
      isDir: !!i.parentId,
      title: i.navigationContext || i.title,
      cw: i,
    },
    title: i.title,
    image: i.poster,
    overline,
    progress,
    progressLabel: i.totalTime > 0 ? `${clock(i.progressTime)} · ${remaining(i.totalTime - i.progressTime)}` : '',
    badge: '',
    // "Nuovo episodio": the series got one since this profile last watched it.
    flag: cardBadgeLabel(i.badge),
    hero: {
      key: `cw:${i.pluginId}:${i.mediaId}`,
      // The hero reads like the show's own page, never the episode's.
      title: show || i.title,
      logo: '',
      year: i.year,
      rating: i.rating,
      genres: i.genres.slice(0, 4),
      plot: i.plot,
      background: isAudioPlugin(i.pluginId) ? fullCoverUrl(i.poster) : i.poster,
      square: isAudioPlugin(i.pluginId),
    },
  };
}
