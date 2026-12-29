// Impostazioni › Download (tv_downloads_screen.dart): the profile's
// server-side downloads. On a TV a finished one plays straight from the
// server (its signed file_url); nothing is copied to the device. A series
// is one row that opens on its downloaded episodes; Back closes it first.

import React, {memo, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {View} from 'react-native';
import {PopIn} from '../components/Motion';
import {Text} from '../components/Text';
import {TVFocusGuideView, useKeplerBackHandler} from '@amazon-devices/react-native-kepler';
import {FocusButton} from '../components/FocusButton';
import {IconName} from '../components/Icon';
import {mycelium} from '../core/api';
import {focusSoon} from '../core/focus';
import {downloadSubtitle, formatBytes, isCancellable} from '../downloads/format';
import {downloadedIndex} from '../downloads/downloadedIndex';
import {episodeRowLabel, groupDownloads, groupInProgress, groupTotalBytes} from '../downloads/groups';
import type {DownloadInfo, ListDownloadsResponse} from '../gen/media';
import {emptyRequest, PlayRequest} from '../player/session';
import {errorText} from '../state/auth';
import {colors, font, scaledStyles, space} from '../theme';
import {Note, Page, Row, SectionHeader} from './ui';
import {Spinner} from '../components/Spinner';

const REFRESH_MS = 5000;

/** What a row does when pressed. Same identities on every render (see below). */
interface ListRowApi {
  /** The download `id` opens its dialog; `land` is the key focus comes back to. */
  open: (id: string, land: string) => void;
  /** A series' row opens its downloaded episodes. */
  series: (land: string) => void;
}

/**
 * One row of the list, memoized. The 5 s poll answers with brand new
 * DownloadInfo objects, and an inline `onPress` per row would put every
 * unchanged row back to work: a series of 300 episodes is ~100 ms of JS per
 * tick. Only primitives go in, the row reads the live list through the api.
 */
const ListRow = memo(function ListRow({
  id,
  land,
  icon,
  label,
  subtitle,
  nav,
  lands,
  first,
  api,
}: {
  id: string;
  /** The key `closed` remembers, so Back from the dialog lands here. */
  land: string;
  icon: IconName;
  label: string;
  subtitle?: string;
  /** A series' row (the chevron) opens its episodes instead of the dialog. */
  nav?: boolean;
  /** This row takes the focus: the first one, or the one the dialog closed on. */
  lands: boolean;
  first: React.RefObject<View | null>;
  api: ListRowApi;
}) {
  const press = useCallback(() => (nav ? api.series(land) : api.open(id, land)), [nav, id, land, api]);
  return (
    <Row ref={lands ? first : undefined} icon={icon} label={label} subtitle={subtitle} nav={nav} onPress={press} />
  );
});

function ActionDialog({
  info,
  onWatch,
  onCancel,
  onDelete,
  onClose,
}: {
  info: DownloadInfo;
  onWatch?: () => void;
  onCancel?: () => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const keplerBack = useKeplerBackHandler();
  const first = useRef<View>(null);
  // Re-armed on the button *set*: the poll can finish the download behind the
  // dialog, and the focused «Annulla download» is then unmounted for
  // «Guarda»/«Elimina» — with deps [] the D-pad would stay on a dead view.
  useEffect(() => focusSoon(() => first.current), [!!onWatch, !!onCancel, !!onDelete]);
  useEffect(() => {
    const sub = keplerBack.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [keplerBack, onClose]);
  return (
    <PopIn style={styles.scrim}>
      <TVFocusGuideView style={styles.card} trapFocusLeft trapFocusRight trapFocusUp trapFocusDown>
        <Text style={styles.title} numberOfLines={2}>
          {info.seriesTitle ? `${info.seriesTitle} · ${info.title}` : info.title}
        </Text>
        <Text style={styles.message}>{downloadSubtitle(info)}</Text>
        <View style={styles.actions}>
          {onWatch ? <FocusButton ref={first} label="Guarda" primary onPress={onWatch} /> : null}
          {onCancel ? (
            <FocusButton ref={onWatch ? undefined : first} label="Annulla download" onPress={onCancel} />
          ) : null}
          {onDelete ? (
            <FocusButton ref={onWatch || onCancel ? undefined : first} label="Elimina" onPress={onDelete} />
          ) : null}
          <FocusButton label="Chiudi" onPress={onClose} />
        </View>
      </TVFocusGuideView>
    </PopIn>
  );
}

export function DownloadsPage({
  onPlay,
  focusToken,
  // The player opened on top of settings: no polling under it.
  covered = false,
}: {
  onPlay: (req: PlayRequest) => void;
  focusToken: number;
  covered?: boolean;
}) {
  const first = useRef<View>(null);
  const [data, setData] = useState<ListDownloadsResponse | null>(null);
  const [error, setError] = useState('');
  // Why a refused action failed («Elimina», «Annulla download»): its own
  // message, because the reload act() starts right after it zeroes `error`.
  const [actionError, setActionError] = useState('');
  const [open, setOpen] = useState<DownloadInfo | null>(null);
  const [refocus, setRefocus] = useState(0);
  // The series whose episodes are shown (its group key), null = the list.
  const [series, setSeries] = useState<string | null>(null);
  // The row focus lands back on when the series closes or a dialog closes:
  // a group key in the list, an episode's download id inside a series.
  const [closed, setClosed] = useState<string | null>(null);
  const keplerBack = useKeplerBackHandler();

  // A read still in flight: on a server slower than REFRESH_MS every tick
  // would add another request behind the previous one.
  const flight = useRef(false);
  const reads = useRef(0);
  const shown = useRef(0);

  const load = useCallback(async () => {
    flight.current = true;
    try {
      const mine = ++reads.current;
      const list = await mycelium.listDownloads();
      // A read from before a delete, answered after the one that followed it.
      if (mine < shown.current) {
        return;
      }
      shown.current = mine;
      setData(list);
      downloadedIndex.apply(list.downloads);
      setError('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      flight.current = false;
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // While something is still being prepared, keep the list fresh.
  const active = data?.downloads.some(isCancellable) ?? false;
  useEffect(() => {
    if (!active || covered) {
      return;
    }
    // The reloads asked for after a cancel or a delete are not skipped: they
    // would leave the list as it was before the action.
    const t = setInterval(() => {
      if (!flight.current) {
        load();
      }
    }, REFRESH_MS);
    return () => clearInterval(t);
  }, [active, covered, load]);

  const close = () => {
    setOpen(null);
    setRefocus(t => t + 1);
  };
  const act = async (fn: () => Promise<unknown>) => {
    close();
    setActionError('');
    try {
      await fn();
    } catch (e) {
      setActionError(errorText(e));
    }
    load();
  };

  // Stable identities: the poll's re-render must not rebuild the groups (and
  // with them every row's props) when the answer did not change the list.
  const list = useMemo(() => data?.downloads ?? [], [data]);
  const groups = useMemo(() => groupDownloads(list), [list]);
  // Gone when its last episode was deleted: back to the list.
  const openSeries = series ? groups.find(g => g.key === series) ?? null : null;

  // The poll replaces the list on every read: the rows are handed ids and read
  // the live download from here, so the api keeps its identity across renders
  // and memo(ListRow) skips the rows a tick did not change.
  const dataRef = useRef<ListDownloadsResponse | null>(null);
  dataRef.current = data;
  const api = useMemo<ListRowApi>(
    () => ({
      open: (id: string, land: string) => {
        const d = dataRef.current?.downloads.find(x => x.downloadId === id);
        if (!d) {
          return;
        }
        setClosed(land);
        setOpen(d);
      },
      series: (land: string) => {
        setSeries(land);
        setRefocus(t => t + 1);
      },
    }),
    [],
  );

  // The dialog's listener keeps the last word: it is added after this one, and
  // re-adding this listener on a re-render would put it back on top, so Back
  // would close the series under the open dialog. The dep is the stable key,
  // not the group object (groupDownloads builds a new one on every render),
  // and the ref lets a listener that is not re-created see the dialog.
  const openRef = useRef<DownloadInfo | null>(null);
  useEffect(() => {
    openRef.current = open;
  }, [open]);
  const openSeriesKey = openSeries?.key ?? null;
  // Newer than the settings stack's listener: Back closes the series first.
  useEffect(() => {
    if (!openSeriesKey) {
      return;
    }
    const key = openSeriesKey;
    const sub = keplerBack.addEventListener('hardwareBackPress', () => {
      if (openRef.current) {
        return false;
      }
      setSeries(null);
      setClosed(key);
      setRefocus(t => t + 1);
      return true;
    });
    return () => sub.remove();
  }, [keplerBack, openSeriesKey]);
  // The dialog reads the live list, not the press-time snapshot: while it is
  // open the poll keeps running (covered is false), so a download can finish
  // behind it and the subtitle and the buttons must follow («Guarda», and no
  // CancelDownload on a download that is already done).
  const live = open ? (data?.downloads.find(d => d.downloadId === open.downloadId) ?? open) : null;

  const watch = (d: DownloadInfo) => {
    setOpen(null);
    onPlay(
      emptyRequest({
        pluginId: d.pluginId,
        streamId: d.streamId || d.mediaId,
        parentId: d.parentId,
        title: d.title,
        showTitle: d.seriesTitle,
        poster: d.poster,
        seasonNumber: d.seasonNumber,
        episodeNumber: d.episodeNumber,
        directUrl: d.fileUrl,
      }),
    );
  };

  return (
    <>
      <Page
        title={openSeries?.title ?? 'Download'}
        first={first}
        // L'errore conta come «qualcosa di focusabile è nato»: i due aim di
        // focusSoon scattano al mount, quando qui c'era solo lo Spinner. Il
        // token conta la *forma* del contenuto (errore / lista vuota / lista),
        // non la sola presenza dei dati: errore→lista e lista→vuota non
        // cambierebbero `(data ? 1 : 0)`, e il focus morirebbe sul nodo
        // smontato («Riprova», o l'ultima riga tolta dal poll).
        focusToken={focusToken + refocus + (data ? (list.length ? 3 : 2) : 0) + (error && !data ? 1 : 0)}>
        {!data && !error ? <Spinner style={styles.spinner} /> : null}
        {actionError ? <Note text={actionError} /> : null}
        {error ? <Note text={`Impossibile caricare i download: ${error}`} /> : null}
        {/* Nothing loaded and no poll running: without a control the D-pad never
            enters the page, and there is no way to try again. */}
        {error && !data ? <FocusButton ref={first} label="Riprova" primary onPress={load} /> : null}
        {data && !list.length ? (
          <Note text="Nessun download. I contenuti scaricati sul server compariranno qui." />
        ) : null}
        {openSeries ? (
          openSeries.items.map((d, i) => {
            // The episode its dialog closed on (its download id), not the first.
            const lands =
              closed && openSeries.items.some(x => x.downloadId === closed) ? d.downloadId === closed : i === 0;
            return (
              <ListRow
                key={d.downloadId}
                id={d.downloadId}
                land={d.downloadId}
                icon={d.status === 'completed' ? 'play' : 'arrowDown'}
                label={episodeRowLabel(d)}
                subtitle={downloadSubtitle(d)}
                lands={lands}
                first={first}
                api={api}
              />
            );
          })
        ) : (
          <>
            {list.length ? <SectionHeader title="Sul server" /> : null}
            {groups.map((g, i) => {
              const lands = closed && groups.some(x => x.key === closed) ? g.key === closed : i === 0;
              if (!g.isSeries) {
                const d = g.items[0];
                return (
                  <ListRow
                    key={g.key}
                    id={d.downloadId}
                    // Remembered so closing the dialog lands focus here back.
                    land={g.key}
                    icon={d.status === 'completed' ? 'play' : 'arrowDown'}
                    label={d.title}
                    subtitle={downloadSubtitle(d)}
                    lands={lands}
                    first={first}
                    api={api}
                  />
                );
              }
              const bytes = groupTotalBytes(g);
              const sub = [
                `${g.items.length} ${g.items.length === 1 ? 'episodio' : 'episodi'}`,
                bytes > 0 ? formatBytes(bytes) : '',
                groupInProgress(g) ? 'in preparazione' : '',
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <ListRow
                  key={g.key}
                  id={g.key}
                  land={g.key}
                  icon="folder"
                  label={g.title}
                  subtitle={sub}
                  nav
                  lands={lands}
                  first={first}
                  api={api}
                />
              );
            })}
          </>
        )}
        {data && data.quotaBytes > 0 ? (
          <Note text={`Spazio usato ${formatBytes(data.usedBytes)} di ${formatBytes(data.quotaBytes)}`} />
        ) : data && data.serverFreeBytes > 0 ? (
          <Note text={`Spazio libero sul server: ${formatBytes(data.serverFreeBytes)}`} />
        ) : null}
      </Page>
      {live ? (
        <ActionDialog
          info={live}
          onClose={close}
          onWatch={live.status === 'completed' && live.fileUrl ? () => watch(live) : undefined}
          onCancel={isCancellable(live) ? () => act(() => mycelium.cancelDownload(live.downloadId)) : undefined}
          onDelete={!isCancellable(live) ? () => act(() => mycelium.deleteDownload(live.downloadId)) : undefined}
        />
      ) : null}
    </>
  );
}

const styles = scaledStyles({
  spinner: {marginTop: 40},
  scrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    width: 900,
    padding: space.l,
    borderRadius: 24,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  title: {color: colors.textHigh, fontSize: font.title * 0.8, fontWeight: '700'},
  message: {color: colors.textMid, fontSize: font.body, marginTop: space.s},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: space.m, marginTop: space.l},
});
