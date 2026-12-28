// Typed mycelium client: one GrpcWebClient plus the auth metadata that
// pileus-player's AuthInterceptor attaches to every call.

import * as auth from '../gen/auth';
import * as media from '../gen/media';
import {CallOptions, GrpcError, GrpcStatus, GrpcWebClient} from './grpcWeb';
import {setImageProxyBase} from './images';
import {notePlugins} from './covers';
import {noteNumbering, numberingOr} from './episodeNumbering';
import {videoCapsHeader} from './videoCapsHeader';

// A card is a series (its own id) or an episode (its show_id).
function noteItems<T extends {items: media.CatalogItem[]}>(pluginId: string, r: T): T {
  for (const i of r.items) {
    noteNumbering(pluginId, i.showId || i.id, i.episodeNumbering);
  }
  return r;
}

export interface ServerInfo {
  name: string;
  version: string;
  http_port: number;
  grpc_port: number;
  setup_done: boolean;
}

interface DetailsEntry {
  at: number;
  promise: Promise<media.DetailsResponse>;
  value?: media.DetailsResponse;
}
/** Long enough to cover focus → OK → page; short enough not to go stale. */
const DETAILS_TTL_MS = 60_000;
const DETAILS_MAX = 24;
const detailsCache = new Map<string, DetailsEntry>();

interface StreamsEntry {
  at: number;
  promise: Promise<media.StreamSource[]>;
}
/** Shorter than the details': sources only feed the page's buttons. */
const STREAMS_TTL_MS = 20_000;
const STREAMS_MAX = 24;
const streamsCache = new Map<string, StreamsEntry>();

class Credentials {
  jwt = '';
  profileId = '';
  profileSession = '';
  httpHost = '';
  httpScheme = 'http';

  metadata(): Record<string, string> {
    const m: Record<string, string> = {};
    // Tell mycelium which base to build image-proxy URLs against.
    if (this.httpHost) {
      m['x-http-host'] = this.httpHost;
      m['x-http-scheme'] = this.httpScheme;
    }
    // What this device can play, so a plugin can send the original only
    // where it can be shown (videoCaps.ts). Not auth: always sent.
    const caps = videoCapsHeader();
    if (caps) {
      m['x-client-caps'] = caps;
    }
    if (this.jwt) {
      m.authorization = `Bearer ${this.jwt}`;
      if (this.profileId) {
        m['x-profile-id'] = this.profileId;
        if (this.profileSession) {
          m['x-profile-session'] = this.profileSession;
        }
      }
    }
    return m;
  }
}

const A = '/mycelium.AuthService/';
const M = '/mycelium.MediaPipeline/';
const P = '/mycelium.PluginService/';

export class Mycelium {
  readonly creds = new Credentials();
  private readonly rpc = new GrpcWebClient('', () => this.creds.metadata());

  setOrigin(origin: string) {
    this.rpc.setOrigin(origin);
    setImageProxyBase(origin);
    const m = /^(https?):\/\/([^/]+)/.exec(origin);
    this.creds.httpScheme = m?.[1] ?? 'http';
    this.creds.httpHost = m?.[2] ?? '';
  }

  get origin() {
    return this.rpc.getOrigin();
  }

  setProfile(profileId: string) {
    if (profileId !== this.creds.profileId) {
      this.creds.profileSession = '';
    }
    this.creds.profileId = profileId;
  }

  /** GET /pileus/info; throws unless the origin really is a Mycelium. */
  async probe(timeoutMs = 6000): Promise<ServerInfo> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(`${this.origin}/pileus/info`, {signal: ctl.signal});
      if (!r.ok) {
        throw new GrpcError(GrpcStatus.UNAVAILABLE, `HTTP ${r.status}`);
      }
      const info = (await r.json()) as ServerInfo;
      if (info?.name !== 'Mycelium') {
        throw new GrpcError(GrpcStatus.FAILED_PRECONDITION, 'Il server risponde ma non è un Mycelium');
      }
      return info;
    } catch (e) {
      if (e instanceof GrpcError) {
        throw e;
      }
      throw new GrpcError(GrpcStatus.UNAVAILABLE, 'Server non raggiungibile');
    } finally {
      clearTimeout(t);
    }
  }

  // ── AuthService ──────────────────────────────────────────────────────────

  authorizeDevice(deviceId: string, pairingCode: string) {
    // pin_hash carries the raw pairing code — the server compares it as-is.
    return this.rpc.unary(A + 'AuthorizeDevice', auth.AuthorizeDeviceRequest, auth.AuthorizeDeviceResponse, {
      deviceId,
      pinHash: pairingCode,
    });
  }

  refreshToken(opts: CallOptions = {}) {
    return this.rpc.unary(A + 'RefreshToken', auth.RefreshTokenRequest, auth.AuthorizeDeviceResponse, {}, opts);
  }

  unpairSelf() {
    return this.rpc.unary(A + 'UnpairSelf', auth.UnpairSelfRequest, auth.UnpairSelfResponse, {}, {timeoutMs: 5000});
  }

  async listProfiles(opts: CallOptions = {}) {
    const r = await this.rpc.unary(A + 'ListProfiles', auth.ListProfilesRequest, auth.ListProfilesResponse, {}, opts);
    return r.profiles;
  }

  createProfile(name: string, avatarUrl = '') {
    return this.rpc.unary(A + 'CreateProfile', auth.CreateProfileRequest, auth.ProfileResponse, {name, avatarUrl});
  }

  updateProfile(profileId: string, name: string, avatarUrl: string) {
    return this.rpc.unary(A + 'UpdateProfile', auth.UpdateProfileRequest, auth.ProfileResponse, {
      profileId,
      name,
      avatarUrl,
    });
  }

  deleteProfile(profileId: string) {
    return this.rpc.unary(A + 'DeleteProfile', auth.DeleteProfileRequest, auth.DeleteProfileResponse, {profileId});
  }

  /** Writes the whole preferences blob (pileus-player's ProfilePrefs JSON). */
  setProfilePreferences(profileId: string, preferencesJson: string) {
    return this.rpc.unary(A + 'SetProfilePreferences', auth.SetProfilePreferencesRequest, auth.ProfileResponse, {
      profileId,
      preferencesJson,
    });
  }

  /** newPin '' removes the PIN. */
  setProfilePin(profileId: string, currentPin: string, newPin: string) {
    return this.rpc.unary(A + 'SetProfilePin', auth.SetProfilePinRequest, auth.SetProfilePinResponse, {
      profileId,
      currentPin,
      newPin,
    });
  }

  /** forgetDevice drops "Ricorda dispositivo": the PIN is asked again here. */
  lockProfile(profileId: string, forgetDevice: boolean) {
    return this.rpc.unary(
      A + 'LockProfile',
      auth.LockProfileRequest,
      auth.LockProfileResponse,
      {
        profileId,
        forgetDevice,
      },
      // Best-effort from forgetDevice: the 20 s unary default (plus the client's
      // 3 s guard) would freeze the settings screen on a dead server.
      {timeoutMs: 5000},
    );
  }

  getDownloadOptions(pluginId: string, streamId: string) {
    return this.rpc.unary(M + 'GetDownloadOptions', media.DownloadOptionsRequest, media.DownloadOptionsResponse, {
      pluginId,
      streamId,
    });
  }

  createDownload(req: Partial<media.CreateDownloadRequest>) {
    const r = {...req, episodeNumbering: numberingOr(req.episodeNumbering, req.pluginId ?? '', req.parentId ?? '')};
    return this.rpc.unary(M + 'CreateDownload', media.CreateDownloadRequest, media.DownloadInfo, r);
  }

  /** Several episodes with the same quality/track choices (season, next N). */
  createDownloads(
    req: Omit<Partial<media.CreateDownloadsRequest>, 'items'> & {
      // Filled in here from what's known of the series when left out.
      items?: (Omit<media.CreateDownloadItem, 'episodeNumbering'> & {episodeNumbering?: media.EpisodeNumbering})[];
    },
  ) {
    const r = {
      ...req,
      items: (req.items ?? []).map(i => ({
        ...i,
        episodeNumbering: numberingOr(i.episodeNumbering, req.pluginId ?? '', i.parentId),
      })),
    };
    return this.rpc.unary(M + 'CreateDownloads', media.CreateDownloadsRequest, media.CreateDownloadsResponse, r);
  }

  async listDownloads() {
    const r = await this.rpc.unary(M + 'ListDownloads', media.ListDownloadsRequest, media.ListDownloadsResponse, {});
    for (const d of r.downloads) {
      noteNumbering(d.pluginId, d.parentId, d.episodeNumbering);
    }
    return r;
  }

  cancelDownload(downloadId: string) {
    return this.rpc.unary(M + 'CancelDownload', media.DownloadIdRequest, media.DownloadActionResponse, {downloadId});
  }

  deleteDownload(downloadId: string) {
    return this.rpc.unary(M + 'DeleteDownload', media.DownloadIdRequest, media.DownloadActionResponse, {downloadId});
  }

  async getPluginSettings(pluginId: string) {
    const r = await this.rpc.unary(
      P + 'GetPluginSettings',
      media.GetPluginSettingsRequest,
      media.GetPluginSettingsResponse,
      {pluginId},
    );
    return r.fields;
  }

  triggerRefresh(pluginId: string) {
    return this.rpc.unary(P + 'TriggerRefresh', media.TriggerRefreshRequest, media.TriggerRefreshResponse, {pluginId});
  }

  /** value '' clears the setting. */
  savePluginSetting(pluginId: string, key: string, value: string) {
    return this.rpc.unary(P + 'SavePluginSetting', media.SavePluginSettingRequest, media.SavePluginSettingResponse, {
      pluginId,
      key,
      value,
    });
  }

  async unlockProfile(profileId: string, pin: string, rememberDevice: boolean) {
    const r = await this.rpc.unary(A + 'UnlockProfile', auth.UnlockProfileRequest, auth.UnlockProfileResponse, {
      profileId,
      pin,
      rememberDevice,
    });
    if (r.sessionToken && profileId === this.creds.profileId) {
      this.creds.profileSession = r.sessionToken;
    }
    return r;
  }

  // ── MediaPipeline ────────────────────────────────────────────────────────

  async listPlugins() {
    const r = await this.rpc.unary(M + 'ListPlugins', media.PluginListRequest, media.PluginListResponse, {});
    notePlugins(r.plugins);
    return r.plugins;
  }

  async getCatalog(pluginId: string, catalogId: string, page = 1) {
    return noteItems(
      pluginId,
      await this.rpc.unary(M + 'GetCatalog', media.CatalogRequest, media.CatalogResponse, {pluginId, catalogId, page}),
    );
  }

  async getContinueWatching(limit = 0) {
    const r = await this.rpc.unary(
      M + 'GetContinueWatching',
      media.ContinueWatchingRequest,
      media.ContinueWatchingResponse,
      {limit},
    );
    for (const i of r.items) {
      noteNumbering(i.pluginId, i.parentId, i.episodeNumbering);
    }
    return r.items;
  }

  async getSearchFilters(pluginId: string) {
    const r = await this.rpc.unary(M + 'GetSearchFilters', media.SearchFiltersRequest, media.SearchFiltersResponse, {
      pluginId,
    });
    return r.filters;
  }

  async search(pluginId: string, query: string, page = 1, filters: Record<string, string> = {}) {
    return noteItems(
      pluginId,
      await this.rpc.unary(M + 'Search', media.SearchRequest, media.SearchResponse, {pluginId, query, page, filters}),
    );
  }

  /**
   * GetDetails, shared for a short while: the home asks for it as soon as a
   * card settles under the focus (prefetchDetails), so the details page
   * opens already filled instead of on a skeleton for 0.2-2 s.
   */
  getDetails(pluginId: string, mediaId: string): Promise<media.DetailsResponse> {
    const key = pluginId + '\u0000' + mediaId;
    const hit = detailsCache.get(key);
    if (hit && Date.now() - hit.at < DETAILS_TTL_MS) {
      return hit.promise;
    }
    const entry: DetailsEntry = {at: Date.now(), promise: this.fetchDetails(pluginId, mediaId)};
    entry.promise.then(
      r => {
        entry.value = r;
      },
      () => {
        if (detailsCache.get(key) === entry) {
          detailsCache.delete(key);
        }
      },
    );
    if (detailsCache.size >= DETAILS_MAX) {
      detailsCache.delete(detailsCache.keys().next().value as string);
    }
    detailsCache.set(key, entry);
    return entry.promise;
  }

  /** Starts GetDetails in the background; errors are the page's to show. */
  prefetchDetails(pluginId: string, mediaId: string) {
    if (pluginId && mediaId) {
      this.getDetails(pluginId, mediaId).catch(() => {});
    }
  }

  /** The details already here (fresh), for a first render without a skeleton. */
  cachedDetails(pluginId: string, mediaId: string): media.DetailsResponse | null {
    const hit = detailsCache.get(pluginId + '\u0000' + mediaId);
    return hit?.value && Date.now() - hit.at < DETAILS_TTL_MS ? hit.value : null;
  }

  private async fetchDetails(pluginId: string, mediaId: string) {
    const r = await this.rpc.unary(M + 'GetDetails', media.DetailsRequest, media.DetailsResponse, {pluginId, mediaId});
    if (r.series) {
      noteNumbering(pluginId, mediaId, r.series.episodeNumbering);
      noteNumbering(pluginId, r.item?.id ?? '', r.series.episodeNumbering);
    } else if (r.episode) {
      noteNumbering(pluginId, r.item?.showId ?? '', r.episode.episodeNumbering);
    }
    if (r.item) {
      noteNumbering(pluginId, r.item.showId || r.item.id, r.item.episodeNumbering);
    }
    return r;
  }

  async browse(pluginId: string, parentId: string, childId = '', page = 1) {
    const r = await this.rpc.unary(M + 'Browse', media.BrowseRequest, media.BrowseResponse, {
      pluginId,
      parentId,
      childId,
      page,
    });
    for (const e of r.episodes) {
      noteNumbering(pluginId, e.showId, e.episodeNumbering);
    }
    return noteItems(pluginId, r);
  }

  /**
   * GetStreams, shared for a short while: reopening the details page inside
   * the details TTL, or a second caller on the same title, reuses the first
   * call instead of starting another round trip (and another spinner).
   */
  getStreams(pluginId: string, mediaId: string): Promise<media.StreamSource[]> {
    const key = pluginId + '\u0000' + mediaId;
    const hit = streamsCache.get(key);
    if (hit && Date.now() - hit.at < STREAMS_TTL_MS) {
      return hit.promise;
    }
    const entry: StreamsEntry = {at: Date.now(), promise: this.fetchStreams(pluginId, mediaId)};
    // A failure is not remembered: the retry has to reach the server.
    entry.promise.then(
      () => {},
      () => {
        if (streamsCache.get(key) === entry) {
          streamsCache.delete(key);
        }
      },
    );
    if (streamsCache.size >= STREAMS_MAX) {
      streamsCache.delete(streamsCache.keys().next().value as string);
    }
    streamsCache.set(key, entry);
    return entry.promise;
  }

  private async fetchStreams(pluginId: string, mediaId: string) {
    const r = await this.rpc.unary(M + 'GetStreams', media.StreamsRequest, media.StreamsResponse, {pluginId, mediaId});
    return r.sources;
  }

  /** ResolveStream, waiting for the final result event. */
  async resolveStream(req: Partial<media.ResolveRequest>, opts: CallOptions = {}): Promise<media.ResolveResponse> {
    const events = await this.rpc.serverStream(
      M + 'ResolveStream',
      media.ResolveRequest,
      media.ResolveStreamEvent,
      req,
      {timeoutMs: 90000, ...opts},
    );
    const result = events.find(e => e.result)?.result;
    if (!result) {
      const last = events.filter(e => e.progress).pop()?.progress;
      throw new GrpcError(GrpcStatus.UNKNOWN, last?.message || 'Nessuno stream risolto');
    }
    return result;
  }

  /**
   * `replay`: progress saved while the server was unreachable, sent now —
   * stored without claiming the profile's playback lease (nothing is
   * playing; claiming would refuse another device for 90 s).
   */
  updateProgress(req: Partial<media.ProgressRequest>, replay = false) {
    // As the server last described the series: keeps "Ep. 350" on the card
    // this write makes.
    const r = {...req, episodeNumbering: numberingOr(req.episodeNumbering, req.pluginId ?? '', req.parentId ?? '')};
    return this.rpc.unary(M + 'UpdateProgress', media.ProgressRequest, media.ProgressResponse, r, {
      timeoutMs: 8000,
      metadata: replay ? {'x-progress-replay': '1'} : undefined,
    });
  }

  deleteProgress(pluginId: string, mediaId: string) {
    return this.rpc.unary(
      M + 'DeleteProgress',
      media.DeleteProgressRequest,
      media.DeleteProgressResponse,
      {pluginId, mediaId},
      {timeoutMs: 8000},
    );
  }

  /** Prepare a stream ahead of Play (best-effort, returns at once). */
  warmStream(pluginId: string, streamId: string) {
    return this.rpc.unary(
      M + 'WarmStream',
      media.WarmStreamRequest,
      media.WarmStreamResponse,
      {pluginId, streamId},
      {timeoutMs: 5000},
    );
  }

  /** New episodes of the series this profile follows, every plugin, newest first. */
  async getNewEpisodes() {
    const r = await this.rpc.unary(M + 'GetNewEpisodes', media.NewEpisodesRequest, media.NewEpisodesResponse, {});
    for (const e of r.items) {
      noteNumbering(e.pluginId, e.seriesId, e.episodeNumbering);
    }
    return r.items;
  }

  /** The release calendar between two dates ("YYYY-MM-DD", inclusive), every plugin merged. */
  async getCalendar(from: string, to: string, followedOnly: boolean) {
    const r = await this.rpc.unary(M + 'GetCalendar', media.CalendarRequest, media.CalendarResponse, {
      from,
      to,
      pluginId: '',
      followedOnly,
    });
    for (const e of r.entries) {
      noteNumbering(e.pluginId, e.seriesId, e.item?.episodeNumbering);
    }
    return r;
  }

  // ── Remote control (telecomando: core/remote.ts) ─────────────────────
  // Long polls: the server answers as soon as there's something, or after
  // ~25 s; the deadline sits above that.

  pollRemote(req: Partial<media.PollRemoteRequest>, signal?: AbortSignal) {
    return this.rpc.unary(M + 'PollRemote', media.PollRemoteRequest, media.PollRemoteResponse, req, {
      timeoutMs: 35000,
      signal,
    });
  }

  /** The TV's answer to a phone's access request (mycelium 2.1.2+). */
  answerRemoteAccess(fromDeviceId: string, allow: boolean) {
    return this.rpc.unary(
      M + 'AnswerRemoteAccess',
      media.AnswerRemoteAccessRequest,
      media.AnswerRemoteAccessResponse,
      {fromDeviceId, allow},
      {timeoutMs: 8000},
    );
  }

  reportRemoteState(state: Partial<media.RemotePlayerState>) {
    return this.rpc.unary(
      M + 'ReportRemoteState',
      media.ReportRemoteStateRequest,
      media.ReportRemoteStateResponse,
      {state: state as media.RemotePlayerState},
      {timeoutMs: 8000},
    );
  }

  /** La mia lista of the active profile; '' = every plugin, newest first. */
  async getMyList(pluginId = '') {
    const r = await this.rpc.unary(M + 'GetMyList', media.MyListRequest, media.MyListResponse, {pluginId});
    return r.items;
  }

  /** The profile's playlists, last changed first, without their songs. */
  async getPlaylists() {
    const r = await this.rpc.unary(M + 'GetPlaylists', media.PlaylistsRequest, media.PlaylistsResponse, {});
    return r.playlists;
  }

  getPlaylist(id: string) {
    return this.rpc.unary(M + 'GetPlaylist', media.PlaylistRequest, media.Playlist, {id});
  }

  /** inList false removes (only plugin_id/media_id matter then). */
  setMyListItem(item: media.MyListItem, inList: boolean) {
    return this.rpc.unary(
      M + 'SetMyListItem',
      media.SetMyListItemRequest,
      media.SetMyListItemResponse,
      {item, inList},
      {timeoutMs: 8000},
    );
  }

  releasePlayback() {
    return this.rpc.unary(
      M + 'ReleasePlayback',
      media.ReleasePlaybackRequest,
      media.ReleasePlaybackResponse,
      {},
      {timeoutMs: 5000},
    );
  }
}

export const mycelium = new Mycelium();
