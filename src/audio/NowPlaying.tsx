// "In riproduzione": the cover, the words or the queue beside it, the bar and
// the buttons below (pileus-player's TvNowPlaying). Leaving it, the music
// goes on.

import React, {memo, useEffect, useRef, useState} from 'react';
import {Animated, View} from 'react-native';
import {useInOut} from '../components/Motion';
import {Spinner} from '../components/Spinner';
import {Text} from '../components/Text';
import {myList, myListItemFrom, useMyList} from '../core/myList';
import * as perf from '../core/perf';
import type {CatalogItem} from '../gen/media';
import {colors, px, scaledStyles} from '../theme';
import {AudioController, SPEEDS, useAudio, useAudioSecond} from './controller';
import {fetchLyrics, lineAt, Lyrics} from './lyrics';
import {AudioTrack, fmtTime, trackItem} from './track';
import {useTrackMenu} from './TrackMenu';
import {Backdrop, ButtonBar, Dir, KeyPage, PageButton, PlayingCover, TrackList, useGlide} from './ui';

type Zone = 'buttons' | 'bar' | 'queue';
/** The arrows on the bar: the player follows once they stop. */
const SEEK_COMMIT_MS = 450;
const LIST_H = 620;
const LINE_H = 62;
/** The cover, and where it stands with nothing beside it: in the middle. */
const COVER = 460;
const ALONE_X = (1920 - 2 * 96 - COVER) / 2;

export function NowPlaying({
  covered,
  onBack,
  onOpen,
  onToast,
}: {
  covered: boolean;
  onBack: () => void;
  /** An artist, an album, a podcast: in the place of this page. */
  onOpen: (item: CatalogItem) => void;
  onToast: (text: string) => void;
}) {
  useEffect(() => perf.enterScreen('audio player'), []);
  const a = useAudio();
  const t = a.track;
  const {items: saved, supported} = useMyList();
  const [zone, setZone] = useState<Zone>('buttons');
  const [picked, setPicked] = useState('play');
  const [queue, setQueue] = useState(false);
  const [at, setAt] = useState(0);
  const [seekTo, setSeekTo] = useState<number | null>(null);
  const seek = useRef({to: null as number | null, steps: 0, timer: null as ReturnType<typeof setTimeout> | null});
  const lyrics = useLyrics(a, t);
  const menu = useTrackMenu({onOpen, onToast});

  // Closed from the phone or with the stop key.
  const was = useRef(false);
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  useEffect(() => {
    if (t) {
      was.current = true;
    } else if (was.current) {
      onBackRef.current();
    }
  }, [t]);
  useEffect(() => {
    const s = seek.current;
    return () => {
      if (s.timer) {
        clearTimeout(s.timer);
      }
    };
  }, []);

  const buttons = t ? buttonsOf(a, t) : [];
  if (t && supported) {
    const on = saved.some(i => i.pluginId === t.pluginId && i.mediaId === t.id);
    buttons.unshift({
      id: 'heart',
      icon: on ? 'heart' : 'heartBorder',
      label: on ? 'Togli dai preferiti' : 'Aggiungi ai preferiti',
      round: true,
      lit: on,
      onPress: () => {
        myList.toggle(myListItemFrom(t.pluginId, trackItem(t)));
      },
    });
  }
  // An episode has one only when something was put after it.
  if (t && (!t.podcast || queue || a.queue.upcoming.length)) {
    buttons.push({
      id: 'queue',
      icon: 'queue',
      label: queue ? 'Chiudi la coda' : 'Coda',
      round: true,
      lit: queue,
      onPress: () => {
        setQueue(!queue);
        setAt(0);
        setZone(queue || !a.queue.upcoming.length ? 'buttons' : 'queue');
      },
    });
  }
  if (t) {
    buttons.push({id: 'more', icon: 'more', label: 'Altro', round: true, onPress: () => menu.open(t)});
  }
  const b = Math.max(
    0,
    buttons.findIndex(x => x.id === picked),
  );
  const upcoming = a.queue.upcoming;
  const inQueue = zone === 'queue' && queue && upcoming.length > 0;
  const row = Math.min(at, Math.max(0, upcoming.length - 1));

  const moveBar = (dir: 1 | -1) => {
    const s = seek.current;
    if (a.duration <= 0) {
      return;
    }
    // Held down it goes faster: an episode lasts hours.
    s.steps++;
    const by = s.steps > 12 ? 60 : s.steps > 5 ? 30 : 10;
    const to = Math.max(0, Math.min(a.duration - 1, (s.to ?? a.position) + dir * by));
    s.to = to;
    setSeekTo(to);
    if (s.timer) {
      clearTimeout(s.timer);
    }
    s.timer = setTimeout(() => {
      a.seek(to);
      s.to = null;
      s.steps = 0;
      setSeekTo(null);
    }, SEEK_COMMIT_MS);
  };

  const openMenu = (held?: boolean) => {
    if (inQueue) {
      const e = upcoming[row];
      menu.open(e.track, () => a.removeFromQueue(e), held);
    } else if (t) {
      menu.open(t);
    }
  };
  const onKey = (dir: Dir, held: boolean) => {
    if (inQueue) {
      if (dir === 'left' || (dir === 'down' && row >= upcoming.length - 1)) {
        setZone('buttons');
      } else if (dir === 'right') {
        if (!held) {
          openMenu();
        }
      } else {
        setAt(Math.max(0, row + (dir === 'down' ? 1 : -1)));
      }
    } else if (zone === 'bar') {
      if (dir === 'left' || dir === 'right') {
        moveBar(dir === 'right' ? 1 : -1);
      } else if (dir === 'down') {
        setZone('buttons');
      } else if (queue && upcoming.length) {
        setZone('queue');
      }
    } else if (dir === 'up') {
      setZone('bar');
    } else if (dir !== 'down') {
      const next = buttons[b + (dir === 'right' ? 1 : -1)];
      if (next) {
        setPicked(next.id);
      }
    }
  };
  const onOk = () => {
    if (inQueue) {
      a.jumpTo(upcoming[row]);
      setQueue(false);
      setPicked('play');
      setZone('buttons');
    } else if (zone === 'bar') {
      a.toggle();
    } else if (!buttons[b]?.disabled) {
      buttons[b]?.onPress();
    }
  };

  const side = queue ? 'queue' : lyrics ? 'words' : t?.notes ? 'notes' : '';
  // It makes room when the words arrive: moved, not laid out again.
  const x = useGlide(side ? 0 : px(ALONE_X), 360, 'player');
  const label = inQueue ? upcoming[row].track.title : zone === 'bar' ? 'Posizione nel brano' : buttons[b]?.label ?? '';
  return (
    <>
      <KeyPage
        covered={covered || menu.isOpen}
        label={label}
        onKey={onKey}
        onOk={onOk}
        onMenu={() => openMenu()}
        onHold={inQueue ? () => openMenu(true) : undefined}
        onBack={() => {
          if (queue) {
            setQueue(false);
            setZone('buttons');
          } else {
            onBack();
          }
        }}>
        <Backdrop uri={t?.cover ?? ''} />
        {t ? (
          <View style={styles.page}>
            <View style={styles.top}>
              <Animated.View collapsable={false} style={[styles.beside, {transform: [{translateX: x}]}]}>
                <PlayingCover uri={t.cover} size={px(COVER)} icon={t.podcast ? 'mic' : 'note'} />
                <View style={styles.under}>
                  {a.context && !t.podcast ? (
                    <Text style={styles.from} numberOfLines={1}>
                      Da «{a.context}»
                    </Text>
                  ) : null}
                  <Text style={styles.title} numberOfLines={2}>
                    {t.title}
                  </Text>
                  <Text style={styles.sub} numberOfLines={1}>
                    {t.subtitle}
                    {/* A single is named after its only song. */}
                    {!t.podcast && t.extra.album && t.extra.album.toLowerCase() !== t.title.toLowerCase()
                      ? ` · ${t.extra.album}`
                      : ''}
                  </Text>
                </View>
              </Animated.View>
              {side ? (
                <Side key={side}>
                  {side === 'queue' ? (
                    upcoming.length ? (
                      <TrackList tracks={upcoming.map(e => e.track)} at={row} active={inQueue} height={px(LIST_H)} />
                    ) : (
                      <Text style={styles.sub}>Non c’è altro in coda.</Text>
                    )
                  ) : side === 'words' && lyrics ? (
                    <Words key={t.id} lyrics={lyrics} a={a} />
                  ) : (
                    <View style={styles.words}>
                      <Text style={styles.notes} numberOfLines={14}>
                        {t.notes}
                      </Text>
                    </View>
                  )}
                </Side>
              ) : null}
            </View>
            {a.error ? <Text style={styles.error}>{a.error}</Text> : null}
            <SeekBar a={a} to={seekTo} on={zone === 'bar'} />
            <ButtonBar buttons={buttons} at={zone === 'buttons' ? b : -1} center />
          </View>
        ) : (
          <View style={styles.center}>
            <Spinner size="large" />
          </View>
        )}
      </KeyPage>
      {menu.node}
    </>
  );
}

function buttonsOf(a: AudioController, t: AudioTrack): PageButton[] {
  const play: PageButton = {
    id: 'play',
    icon: a.error ? 'refresh' : a.playing ? 'pause' : 'play',
    label: a.error ? (a.elsewhere ? 'Riproduci qui' : 'Riprova') : a.playing ? 'Pausa' : 'Riproduci',
    // Said in full: an arrow alone doesn't tell it takes the music over.
    round: !a.elsewhere,
    big: !a.elsewhere,
    onPress: a.error ? a.retry : a.toggle,
  };
  if (t.podcast) {
    const speed = `${a.speed}×`.replace('.', ',');
    return [
      {id: 'back', label: '−15 s', onPress: () => a.seekBy(-15)},
      play,
      {id: 'forward', label: '+30 s', onPress: () => a.seekBy(30)},
      {
        id: 'speed',
        icon: 'speed',
        label: speed,
        onPress: () => a.setSpeed(SPEEDS[(SPEEDS.indexOf(a.speed) + 1) % SPEEDS.length]),
      },
    ];
  }
  const repeat = a.queue.repeat;
  return [
    {
      id: 'shuffle',
      icon: 'shuffle',
      label: 'Casuale',
      round: true,
      lit: a.queue.shuffled,
      onPress: () => a.toggleShuffle(),
    },
    {id: 'previous', icon: 'skipPrevious', label: 'Precedente', round: true, onPress: a.previous},
    play,
    {id: 'next', icon: 'skipNext', label: 'Successivo', round: true, disabled: !a.queue.next, onPress: a.next},
    {
      id: 'repeat',
      icon: repeat === 'one' ? 'repeatOne' : 'repeat',
      label: repeat === 'off' ? 'Ripeti: no' : repeat === 'all' ? 'Ripeti: tutto' : 'Ripeti: questo brano',
      round: true,
      lit: repeat !== 'off',
      onPress: () => a.cycleRepeat(),
    },
  ];
}

function useLyrics(a: AudioController, t: AudioTrack | null): Lyrics | null {
  const [found, setFound] = useState<{id: string; lyrics: Lyrics} | null>(null);
  const id = t && !t.podcast ? t.id : '';
  useEffect(() => {
    let alive = true;
    if (t && id) {
      fetchLyrics(t, a.duration).then(
        l => alive && l && setFound({id, lyrics: l}),
        () => {},
      );
    }
    return () => {
      alive = false;
    };
    // The song, not the object that describes it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return found && found.id === id ? found.lyrics : null;
}

/** What is beside the cover fades in. */
function Side({children}: {children: React.ReactNode}) {
  const v = useInOut(false, 'player', 240);
  return (
    <Animated.View collapsable={false} style={[styles.side, {opacity: v}]}>
      {children}
    </Animated.View>
  );
}

/** The words, following the song by themselves. */
function Words({lyrics, a}: {lyrics: Lyrics; a: AudioController}) {
  const {synced, lines} = lyrics;
  const n = lines.length;
  // Without timing: they go by with the song.
  const now = () =>
    synced ? lineAt(lyrics, a.position + 0.2) : Math.floor((a.position / Math.max(1, a.duration)) * n);
  const nowRef = useRef(now);
  nowRef.current = now;
  // Asked often, drawn only when the line changes.
  const [line, setLine] = useState(now);
  useEffect(() => {
    const timer = setInterval(() => setLine(nowRef.current()), 250);
    return () => clearInterval(timer);
  }, []);
  const fit = Math.floor(LIST_H / LINE_H);
  const from = Math.max(0, Math.min(line - 3, n - fit));
  const y = useGlide(-from * px(LINE_H), 350);
  return (
    <View style={styles.words}>
      <View style={styles.pane}>
        <Animated.View collapsable={false} style={{transform: [{translateY: y}]}}>
          {lines.map((l, i) =>
            i < from - 3 || i > from + fit + 3 ? null : (
              <Line
                key={i}
                at={i}
                text={l.text || '♪'}
                state={!synced ? '' : i === line ? 'sung' : i < line ? 'past' : ''}
              />
            ),
          )}
        </Animated.View>
      </View>
    </View>
  );
}

const Line = memo(function Line({at, text, state}: {at: number; text: string; state: '' | 'sung' | 'past'}) {
  return (
    <Text numberOfLines={1} style={[styles.line, {top: at * px(LINE_H)}, state ? styles[state] : null]}>
      {text}
    </Text>
  );
});

function SeekBar({a, to, on}: {a: AudioController; to: number | null; on: boolean}) {
  useAudioSecond();
  const total = a.duration;
  const at = to ?? a.position;
  const part = total > 0 ? Math.max(0, Math.min(1, at / total)) : 0;
  return (
    <View style={styles.bar}>
      <Text style={styles.time}>{fmtTime(at)}</Text>
      <View style={styles.rail}>
        <View style={[styles.groove, on && styles.thick]}>
          <View style={[styles.done, {width: `${part * 100}%`}]} />
        </View>
        {on ? <View style={[styles.knob, {left: `${part * 100}%`}]} /> : null}
      </View>
      <Text style={[styles.time, styles.end]}>{total > 0 ? fmtTime(total) : '--:--'}</Text>
    </View>
  );
}

const styles = scaledStyles({
  page: {flex: 1, paddingHorizontal: 96, paddingTop: 54, paddingBottom: 30},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  top: {flex: 1, flexDirection: 'row', alignItems: 'center'},
  beside: {width: 620},
  under: {marginTop: 26},
  side: {flex: 1, marginLeft: 56, height: LIST_H},
  from: {color: colors.textMid, fontSize: 21, marginBottom: 4},
  title: {color: '#fff', fontSize: 46, fontWeight: '700'},
  sub: {color: colors.textMid, fontSize: 28, marginTop: 6},
  notes: {color: colors.textMid, fontSize: 24, lineHeight: 34},
  error: {color: colors.error, fontSize: 23, marginBottom: 10},
  words: {flex: 1, justifyContent: 'center'},
  pane: {height: Math.floor(LIST_H / LINE_H) * LINE_H, overflow: 'hidden'},
  line: {
    position: 'absolute',
    left: 0,
    right: 0,
    color: 'rgba(255,255,255,0.62)',
    fontSize: 34,
    fontWeight: '700',
    height: LINE_H,
  },
  sung: {color: '#fff'},
  past: {color: 'rgba(255,255,255,0.32)'},
  bar: {flexDirection: 'row', alignItems: 'center', height: 40, marginBottom: 10},
  time: {color: colors.textMid, fontSize: 21, width: 110},
  end: {textAlign: 'right'},
  rail: {flex: 1, height: 28, justifyContent: 'center'},
  groove: {height: 7, borderRadius: 7, backgroundColor: 'rgba(255,255,255,0.24)', overflow: 'hidden'},
  thick: {height: 12},
  done: {height: 12, backgroundColor: '#fff'},
  knob: {
    position: 'absolute',
    top: 1,
    width: 26,
    height: 26,
    marginLeft: -13,
    borderRadius: 13,
    backgroundColor: '#fff',
  },
});
