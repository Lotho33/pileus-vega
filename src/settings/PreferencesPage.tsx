// Impostazioni › Preferenze (preferences_screen.dart), the part that applies
// to Vega: subtitle style (profile blob, synced with the other apps), and the
// player's quality cap and playback reserve, and "Hardware modesto" (per
// device). The Android-only switches (software decoding, compatible
// rendering) have no counterpart here.

import React, {useEffect, useRef, useState} from 'react';
import {View} from 'react-native';
import {Text} from '../components/Text';
import {
  DevicePrefs,
  LIVE_BUFFER,
  loadDevicePrefs,
  loadedDevicePrefs,
  MAX_HEIGHT_OPTIONS,
  saveDevicePrefs,
  VOD_BUFFER,
} from '../core/devicePrefs';
import {autoLowPower, LowPowerSetting} from '../core/lowPower';
import {
  NEXT_EPISODE_OPTIONS,
  nextEpisodeLabel,
  parseAutoplay,
  SKIP_INTRO_OPTIONS,
  skipIntroLabel,
  writeAutoplay,
} from '../core/autoplay';
import {adoptProfileBlob, writeProfileBlob} from '../core/profileBlob';
import {INSET_OPTIONS, InsetSetting, insetLabel, saveScreenInset, screenInsetSetting} from '../core/screenInset';
import {
  argbToCss,
  parseSubtitleStyle,
  SUBTITLE_COLORS,
  SUBTITLE_PADDING,
  SUBTITLE_SIZE,
  writeSubtitleStyle,
} from '../core/prefs';
import {parsePreferredLanguage, PreferredLanguage, writePreferredLanguage} from '../core/language';
import {useAuth} from '../state/auth';
import {scaledStyles} from '../theme';
import {Note, Page, Row, SectionHeader, StepperRow} from './ui';

const SAVE_AFTER_MS = 700;

const heightLabel = (h: number) => (h === 0 ? 'Automatica' : `${h}p`);

const LOW_POWER_OPTIONS: LowPowerSetting[] = ['auto', 'on', 'off'];
const lowPowerLabel = (v: LowPowerSetting) =>
  v === 'on' ? 'Sì' : v === 'off' ? 'No' : `Automatico (${autoLowPower() ? 'attivo' : 'non attivo'})`;

function step(v: number, r: {min: number; max: number; step: number}, dir: -1 | 1) {
  return Math.min(r.max, Math.max(r.min, v + dir * r.step));
}

const around = <T,>(options: T[], v: T, dir: -1 | 1): T =>
  options[(options.indexOf(v) + dir + options.length) % options.length];

/**
 * A profile setting moved with ←/→: shown at once, saved once it settles.
 * A write that never landed must not stay on screen as the choice: it goes
 * back to what the server holds, and `failed` says so.
 */
function useSteppedSetting<T>(
  read: () => T,
  write: (json: string, v: T) => string,
  save: ((apply: (json: string) => string) => Promise<unknown>) | null,
): [T, (v: T) => void, boolean] {
  const [value, setValue] = useState<T>(read);
  const [failed, setFailed] = useState(false);
  const saved = useRef(value);
  /** Counts the choices: a newer one is what the screen shows. */
  const choice = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<(() => void) | null>(null);

  const update = (next: T) => {
    setValue(next);
    const mine = ++choice.current;
    if (timer.current) {
      clearTimeout(timer.current);
    }
    pending.current = () => {
      timer.current = null;
      save?.(json => write(json, next))
        .then(() => {
          setFailed(false);
          saved.current = next;
        })
        .catch(() => {
          // A newer choice is waiting or on its way: its own save tells how
          // it went.
          if (choice.current !== mine) {
            return;
          }
          setValue(saved.current);
          setFailed(true);
        });
    };
    timer.current = setTimeout(pending.current, SAVE_AFTER_MS);
  };

  // No timer outlives the page, and a value stepped just before leaving is
  // still saved — dropping it would lose the choice the same way.
  useEffect(
    () => () => {
      if (!timer.current) {
        return;
      }
      clearTimeout(timer.current);
      const run = pending.current;
      pending.current = null;
      run?.();
    },
    [],
  );
  return [value, update, failed];
}

export function PreferencesPage() {
  const first = useRef<View>(null);
  // Already loaded at start-up: the whole page at once, not its device
  // rows a moment after the rest.
  const [prefs, setPrefs] = useState<DevicePrefs | null>(loadedDevicePrefs);
  const {profile, updateProfile, session} = useAuth();
  const saveBlob = (apply: (json: string) => string) =>
    // SetProfilePreferences replaces the whole blob, and more writers are on
    // it (the debounced steppers, the language row, the plugin page): blob and
    // queue are shared in core/profileBlob, so each payload is built on the
    // blob the server last returned, one write at a time. Building on the blob
    // of the render where the row was pressed instead makes a write erase
    // another one, with no error shown.
    writeProfileBlob(profile?.profileId ?? '', apply).then(r => updateProfile(r));
  const save = profile ? saveBlob : null;
  const blobNow = profile?.preferencesJson ?? '';
  const [sub, updateSub, subFailed] = useSteppedSetting(
    () => parseSubtitleStyle(blobNow, session.deviceId),
    (json, v) => writeSubtitleStyle(json, v, session.deviceId),
    save,
  );
  const [skipIntro, updateSkipIntro, skipFailed] = useSteppedSetting(
    () => parseAutoplay(blobNow).skipIntroSec,
    (json, v) => writeAutoplay(json, {skipIntroSec: v}),
    save,
  );
  const [nextEpisode, updateNextEpisode, nextFailed] = useSteppedSetting(
    () => parseAutoplay(blobNow).nextEpisodeSec,
    (json, v) => writeAutoplay(json, {nextEpisodeSec: v}),
    save,
  );
  const stepNum = (v: number, r: {min: number; max: number; step: number}, dir: -1 | 1) =>
    Math.min(r.max, Math.max(r.min, v + dir * r.step));
  const colorIdx = Math.max(
    0,
    SUBTITLE_COLORS.findIndex(c => c.argb === sub.colorArgb),
  );

  // "Lingua preferita" (preferences_screen.dart _PreferredLanguagePrefRow):
  // which language version a Play picks, synced with the profile.
  const [lang, setLang] = useState<PreferredLanguage>(() => parsePreferredLanguage(profile?.preferencesJson ?? ''));
  const [langNote, setLangNote] = useState('');
  const toggleLang = () => {
    if (!profile) {
      return;
    }
    const next: PreferredLanguage = lang === 'original' ? 'it' : 'original';
    setLang(next);
    saveBlob(json => writePreferredLanguage(json, next))
      .then(() => setLangNote(''))
      .catch(() => {
        setLang(lang);
        setLangNote('Impossibile salvare la lingua preferita.');
      });
  };

  useEffect(() => {
    // On opening only: our own writes go through core/profileBlob from now on.
    adoptProfileBlob(profile?.preferencesJson ?? '');
    loadDevicePrefs().then(setPrefs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [inset, setInset] = useState<InsetSetting>(screenInsetSetting);
  const stepInset = (dir: -1 | 1) => {
    const n = INSET_OPTIONS.length;
    const next = INSET_OPTIONS[(INSET_OPTIONS.indexOf(inset) + dir + n) % n];
    setInset(next);
    saveScreenInset(next);
  };

  const update = (p: DevicePrefs) => {
    setPrefs(p);
    saveDevicePrefs(p);
  };

  return (
    <Page title="Preferenze" first={first} focusToken={prefs ? 1 : 0}>
      <SectionHeader title="Lingua" />
      <Row
        ref={first}
        label="Preferisci la versione originale sottotitolata"
        value={lang === 'original' ? 'Sì' : 'No'}
        onPress={toggleLang}
      />
      <Note
        text={
          langNote ||
          "Spenta: italiano. Al Play parte questa versione quando c'è; si può sempre scegliere l'altra dalla scheda del titolo."
        }
      />
      <SectionHeader title="Riproduzione" />
      <StepperRow
        label="Salta la sigla da solo"
        subtitle="Sigla iniziale e riassunto, quando se ne conoscono i tempi"
        value={skipIntroLabel(skipIntro)}
        onStep={dir => updateSkipIntro(around(SKIP_INTRO_OPTIONS, skipIntro, dir))}
      />
      <StepperRow
        label="Prossimo episodio"
        subtitle="Quando parte da solo, dalla sigla finale o alla fine"
        value={nextEpisodeLabel(nextEpisode)}
        onStep={dir => updateNextEpisode(around(NEXT_EPISODE_OPTIONS, nextEpisode, dir))}
      />
      <Note
        text={
          skipFailed || nextFailed
            ? 'Impossibile salvare le scelte di riproduzione.'
            : 'Valgono per questo profilo, su tutti i dispositivi. Durante il conto, Indietro lo ferma.'
        }
      />
      <SectionHeader title="Sottotitoli" />
      <View style={styles.preview}>
        <Text
          style={[
            styles.sample,
            {fontSize: sub.fontSize, lineHeight: sub.fontSize * 1.4, color: argbToCss(sub.colorArgb)},
            sub.bgEnabled ? styles.sampleBg : styles.sampleShadow,
          ]}>
          Così appariranno i sottotitoli
        </Text>
      </View>
      <StepperRow
        label="Dimensione"
        value={`${sub.fontSize}px`}
        onStep={dir => updateSub({...sub, fontSize: stepNum(sub.fontSize, SUBTITLE_SIZE, dir)})}
      />
      <StepperRow
        label="Colore testo"
        value={SUBTITLE_COLORS[colorIdx].label}
        onStep={dir => {
          const n = SUBTITLE_COLORS.length;
          updateSub({...sub, colorArgb: SUBTITLE_COLORS[(colorIdx + dir + n) % n].argb});
        }}
      />
      <Row
        label="Sfondo sottotitoli"
        value={sub.bgEnabled ? 'Sì' : 'No'}
        onPress={() => updateSub({...sub, bgEnabled: !sub.bgEnabled})}
      />
      <StepperRow
        label="Posizione verticale"
        subtitle="Distanza dal bordo inferiore"
        value={`${sub.bottomPadding}px`}
        onStep={dir => updateSub({...sub, bottomPadding: stepNum(sub.bottomPadding, SUBTITLE_PADDING, dir)})}
      />
      {subFailed ? (
        <Note text="Impossibile salvare lo stile dei sottotitoli." />
      ) : (
        <Note text="Valgono per questo profilo su questo dispositivo." />
      )}
      <SectionHeader title="Player" />
      {prefs ? (
        <>
          <StepperRow
            label="Qualità video massima"
            subtitle="Tetto alla risoluzione scelta in automatico"
            value={heightLabel(prefs.maxVideoHeight)}
            onStep={dir => {
              const i = MAX_HEIGHT_OPTIONS.indexOf(prefs.maxVideoHeight);
              const n = MAX_HEIGHT_OPTIONS.length;
              update({...prefs, maxVideoHeight: MAX_HEIGHT_OPTIONS[(i + dir + n) % n]});
            }}
          />
          <StepperRow
            label="Riserva di riproduzione"
            subtitle="Secondi di video caricati in anticipo"
            value={`${prefs.vodBufferSec} s`}
            onStep={dir => update({...prefs, vodBufferSec: step(prefs.vodBufferSec, VOD_BUFFER, dir)})}
          />
          <StepperRow
            label="Riserva di riproduzione (live)"
            subtitle="Più alta regge meglio una rete instabile, ma resta più indietro"
            value={`${prefs.liveBufferSec} s`}
            onStep={dir => update({...prefs, liveBufferSec: step(prefs.liveBufferSec, LIVE_BUFFER, dir)})}
          />
          <Note text="Valgono per questo dispositivo, dalla prossima riproduzione. ← e → cambiano il valore." />
          <SectionHeader title="Interfaccia" />
          <StepperRow
            label="Hardware modesto"
            subtitle="Meno effetti grafici (aloni, ingrandimenti, dissolvenze) e immagini più leggere"
            value={lowPowerLabel(prefs.lowPower)}
            onStep={dir => {
              const i = LOW_POWER_OPTIONS.indexOf(prefs.lowPower);
              const n = LOW_POWER_OPTIONS.length;
              update({...prefs, lowPower: LOW_POWER_OPTIONS[(i + dir + n) % n]});
            }}
          />
          <Note text="Automatico lo attiva sui televisori più lenti. Vale per questo dispositivo, subito." />
          <StepperRow
            label="Animazioni (BETA)"
            subtitle="Transizioni, ingrandimenti e dissolvenze: ancora in rifinitura"
            value={prefs.animations ? 'Sì' : 'No'}
            onStep={() => update({...prefs, animations: !prefs.animations})}
          />
          <Note text="Spente resta solo lo scorrimento delle righe. Vale per questo dispositivo." />
          <StepperRow
            label="Margine schermo"
            subtitle="Rimpicciolisce l'interfaccia se il televisore ne taglia i bordi"
            value={insetLabel(inset)}
            onStep={stepInset}
          />
          <Note text="Automatico lascia un margine con l'uscita 4K, dove molti televisori tagliano i bordi. Vale per questo dispositivo, subito." />
        </>
      ) : null}
    </Page>
  );
}

const styles = scaledStyles({
  preview: {
    height: 180,
    marginHorizontal: 16,
    marginVertical: 8,
    borderRadius: 12,
    backgroundColor: '#2a3340',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 24,
    overflow: 'hidden',
  },
  // fontSize comes from the profile in dp (inline), not 1080p pixels.
  sample: {fontWeight: '500', paddingHorizontal: 12},
  sampleBg: {backgroundColor: 'rgba(0,0,0,0.667)'},
  sampleShadow: {textShadowColor: 'rgba(0,0,0,0.9)', textShadowRadius: 6},
});
