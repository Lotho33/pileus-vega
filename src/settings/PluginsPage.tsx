// Impostazioni › Plugin (settings_plugins_screen.dart + plugin_settings_
// screen.dart). Order and visibility of plugins and of their home sections
// live in the profile's preferences blob, so every device of the profile
// follows them; the plugin's own fields are its server-side settings.

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {View} from 'react-native';
import {mycelium} from '../core/api';
import {parsePluginPrefs, PluginPrefs, writePluginPrefs} from '../core/prefs';
import {adoptProfileBlob, writeProfileBlob} from '../core/profileBlob';
import type {PluginInfo, PluginSettingField} from '../gen/media';
import {errorText, useAuth} from '../state/auth';
import {px} from '../theme';
import {ReorderDialog} from './ReorderDialog';
import {TextDialog} from './TextDialog';
import {Note, Page, Row, SectionHeader} from './ui';
import {FocusButton} from '../components/FocusButton';
import {Spinner} from '../components/Spinner';

/** Saves `next` into the active profile's blob, keeping its other blocks. */
function usePluginPrefs() {
  const {profile, updateProfile} = useAuth();
  // SetProfilePreferences writes the whole blob and the settings page writes it
  // too: blob and queue are shared in core/profileBlob, so this payload is
  // built on the blob the server last returned and the writes go one after the
  // other. Building on the snapshot of this render would undo a write of the
  // other page still in flight, with no error shown.
  useEffect(() => {
    // On opening only: our own writes go through core/profileBlob from now on.
    adoptProfileBlob(profile?.preferencesJson ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Keep the value we just set, until the server's answer confirms it.
  const [own, setOwn] = useState<PluginPrefs | null>(null);
  const prefs = own ?? parsePluginPrefs(profile?.preferencesJson ?? '');
  const save = useCallback(
    (next: PluginPrefs) => {
      if (!profile) {
        return Promise.resolve();
      }
      setOwn(next);
      return writeProfileBlob(profile.profileId, json => writePluginPrefs(json, next))
        .then(r => updateProfile(r))
        .catch(e => {
          // A write that never landed must not stay on screen as saved.
          setOwn(null);
          throw e;
        });
    },
    [profile, updateProfile],
  );
  return {prefs, save};
}

/** Every plugin, the profile's order first (hidden ones included). */
export function orderedPlugins(list: PluginInfo[], order: string[]): PluginInfo[] {
  const rank = new Map(order.map((id, i) => [id, i]));
  // Unsaved ones by id, as the home's nav (core/prefs applyPluginPrefs).
  return [...list]
    .sort((a, b) => (a.pluginId < b.pluginId ? -1 : a.pluginId > b.pluginId ? 1 : 0))
    .map((p, i) => ({p, r: rank.get(p.pluginId) ?? order.length + i}))
    .sort((a, b) => a.r - b.r)
    .map(x => x.p);
}

function statusText(p: PluginInfo): string {
  if (p.needsConfig) {
    return 'Da configurare';
  }
  if (p.statusLabel === 'syncing') {
    return 'Sincronizzazione in corso';
  }
  if (p.statusLabel === 'error') {
    return `Errore${p.statusDetail ? `: ${p.statusDetail}` : ''}`;
  }
  return `${p.catalogs.length} ${p.catalogs.length === 1 ? 'sezione' : 'sezioni'}`;
}

/**
 * L'ultima lista letta. Tornando indietro da un plugin la pagina si rimonta
 * (PageSlot chiave la pagina con la sua identità): senza questa la lista
 * ripartirebbe da `null` e, per tutto il tempo di ListPlugins (fino a ~23 s),
 * lo schermo avrebbe solo lo spinner e nessuna riga focusabile.
 */
let lastList: PluginInfo[] | null = null;

export function PluginsPage({onOpen}: {onOpen: (p: PluginInfo) => void}) {
  const first = useRef<View>(null);
  const {prefs, save} = usePluginPrefs();
  const [list, setList] = useState<PluginInfo[] | null>(lastList);
  const [error, setError] = useState('');
  const [reorder, setReorder] = useState(false);
  const [focusToken, setFocusToken] = useState(0);

  const reload = useCallback(() => {
    mycelium
      .listPlugins()
      .then(res => {
        lastList = res;
        setList(res);
        setError('');
      })
      .catch(e => setError(errorText(e)));
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const plugins = list ? orderedPlugins(list, prefs.order) : [];
  const shown = plugins.filter(p => !prefs.hidden.has(p.pluginId));
  const hidden = plugins.filter(p => prefs.hidden.has(p.pluginId));
  return (
    <>
    <Page title="Impostazioni plugin" first={first} focusToken={(list ? 1 : 0) + focusToken + (error && !list ? 1 : 0)}>
      {!list && !error ? <Spinner style={{marginTop: px(40)}} /> : null}
      {error ? <Note text={`Impossibile raggiungere il server: ${error}`} /> : null}
      {/* Con la lista mai arrivata non c'è nessuna riga focusabile dentro la
          pagina: senza un controllo il D-pad non ci entra e non c'è modo di
          ritentare, se non uscendo e rientrando. */}
      {error && !list ? <FocusButton ref={first} label="Riprova" primary onPress={reload} /> : null}
      {list && list.length > 1 ? (
        <Row
          ref={first}
          icon="arrowDown"
          label="Riordina plugin"
          subtitle="L'ordine della barra laterale, su tutti i dispositivi del profilo"
          nav
          onPress={() => setReorder(true)}
        />
      ) : null}
      {shown.length ? <SectionHeader title="Plugin" /> : null}
      {shown.map((p, i) => (
        <Row
          key={p.pluginId}
          ref={i === 0 && list && list.length <= 1 ? first : undefined}
          icon="extension"
          label={p.name || p.pluginId}
          subtitle={statusText(p)}
          nav
          onPress={() => onOpen(p)}
        />
      ))}
      {hidden.length ? <SectionHeader title="Plugin nascosti" /> : null}
      {hidden.map(p => (
        <Row
          key={p.pluginId}
          icon="extension"
          label={p.name || p.pluginId}
          subtitle="Nascosto dalla home"
          nav
          onPress={() => onOpen(p)}
        />
      ))}
      {list && !list.length ? <Note text="Nessun plugin installato: si installano dalla dashboard di Mycelium, nel browser." /> : null}
    </Page>
    {reorder ? (
      <ReorderDialog
        plugins={plugins}
        onClose={() => {
          setReorder(false);
          setFocusToken(t => t + 1);
        }}
        onSave={order => {
          save({...prefs, order}).catch(e => setError(errorText(e)));
        }}
      />
    ) : null}
    </>
  );
}

function fieldValue(f: PluginSettingField): string {
  if (f.type === 'password') {
    return f.isSet ? '••••••' : 'Non impostato';
  }
  if (f.type === 'bool') {
    return f.currentValue === 'true' ? 'Sì' : 'No';
  }
  return f.currentValue || 'Non impostato';
}

export function PluginPage({plugin}: {plugin: PluginInfo}) {
  const first = useRef<View>(null);
  const {prefs, save} = usePluginPrefs();
  const [fields, setFields] = useState<PluginSettingField[] | null>(null);
  const [editing, setEditing] = useState<PluginSettingField | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  /** Of the field being edited, shown in its dialog. */
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [focusToken, setFocusToken] = useState(0);
  const id = plugin.pluginId;

  // A failed read must not land on the empty state: [] would say the plugin
  // has no settings for this profile, and there is no way to tell the two.
  const loadFields = useCallback(() => {
    mycelium
      .getPluginSettings(id)
      .then(f => {
        setFields(f);
        setLoadError('');
      })
      .catch(e => setLoadError(errorText(e)));
  }, [id]);

  useEffect(() => {
    loadFields();
  }, [loadFields]);

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setNote('');
    try {
      await fn();
      if (done) {
        setNote(done);
      }
    } catch (e) {
      setNote(errorText(e));
    }
  };

  const hidden = prefs.hidden.has(id);
  const cat = prefs.catalogs[id] ?? {order: [], hidden: new Set<string>()};
  const toggleCatalog = (catalogId: string) => {
    const h = new Set(cat.hidden);
    if (h.has(catalogId)) {
      h.delete(catalogId);
    } else {
      h.add(catalogId);
    }
    act(() => save({...prefs, catalogs: {...prefs.catalogs, [id]: {order: cat.order, hidden: h}}}));
  };

  const saveField = async (f: PluginSettingField, value: string) => {
    setBusy(true);
    setError('');
    try {
      await mycelium.savePluginSetting(id, f.id, value);
      setEditing(null);
      setFocusToken(t => t + 1);
      loadFields();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Page title={plugin.name || id} first={first} focusToken={focusToken}>
        <SectionHeader title="Home" />
        <Row
          ref={first}
          icon="visibility"
          label="Mostra nella home"
          value={hidden ? 'No' : 'Sì'}
          onPress={() => {
            const h = new Set(prefs.hidden);
            if (hidden) {
              h.delete(id);
            } else {
              h.add(id);
            }
            act(() => save({...prefs, hidden: h}));
          }}
        />
        {plugin.catalogs.length ? <SectionHeader title="Sezioni in home" /> : null}
        {plugin.catalogs.map(c => (
          <Row
            key={c.id}
            label={c.name || c.id}
            value={cat.hidden.has(c.id) ? 'Nascosta' : 'Visibile'}
            onPress={() => toggleCatalog(c.id)}
          />
        ))}
        <SectionHeader title="Configurazione" />
        {fields === null && !loadError ? <Spinner /> : null}
        {loadError ? <Note text={`Impossibile caricare le impostazioni: ${loadError}`} /> : null}
        {fields !== null && !fields.length ? <Note text="Questo plugin non ha impostazioni per il profilo." /> : null}
        {fields?.map(f => (
          <Row
            key={f.id}
            label={`${f.label || f.id}${f.required ? ' *' : ''}`}
            value={fieldValue(f)}
            nav={f.type !== 'bool'}
            onPress={() =>
              f.type === 'bool'
                ? act(async () => {
                    await mycelium.savePluginSetting(id, f.id, f.currentValue === 'true' ? 'false' : 'true');
                    loadFields();
                  })
                : setEditing(f)
            }
          />
        ))}
        <SectionHeader title="Dati" />
        <Row
          icon="refresh"
          label="Aggiorna ora"
          subtitle="Avvia subito la sincronizzazione del plugin"
          onPress={() =>
            act(async () => {
              const r = await mycelium.triggerRefresh(id);
              setNote(r.ok ? r.message || 'Aggiornamento avviato.' : r.message || 'Aggiornamento già in corso.');
            })
          }
        />
        {note ? <Note text={note} /> : null}
      </Page>
      {editing ? (
        <TextDialog
          title={editing.label || editing.id}
          message={editing.type === 'password' && editing.isSet ? 'Lascia vuoto per cancellare il valore salvato.' : undefined}
          initial={editing.type === 'password' ? '' : editing.currentValue}
          layout={editing.type === 'number' ? 'digits' : 'text'}
          secure={editing.type === 'password'}
          maxLength={256}
          allowEmpty
          busy={busy}
          error={error}
          onCancel={() => {
            setEditing(null);
            setError('');
            setFocusToken(t => t + 1);
          }}
          onSubmit={v => saveField(editing, v)}
        />
      ) : null}
    </>
  );
}
