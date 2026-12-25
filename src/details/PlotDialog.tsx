// The whole plot of a title and everything else known about it (cast,
// direction, genres…), in a scrolling dialog ("Trama" on the details pages):
// there the plot and the cast are cut to a line or two and a Text can't take
// focus to scroll. ↑/↓ scroll, OK or Back close. Drawn like the home's
// "Dettagli" popup (MediaInfoPopup): same card, sections and centred
// "Chiudi" bar, so the app has one look for "read more".

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ScrollView, useWindowDimensions, View} from 'react-native';
import {PopIn, usePresenceLeaving} from '../components/Motion';
import {Text} from '../components/Text';
import {TVFocusGuideView, useKeplerBackHandler, useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {CloseBar, popupFs, popupStyles as ps, Section} from './MediaInfoPopup';

export interface InfoFact {
  label: string;
  value: string;
}

/** The facts the dialog lists under the plot, empty ones left out. */
export function infoFacts(o: {
  cast?: string[];
  directors?: string[];
  creators?: string[];
  genres?: string[];
  network?: string;
  status?: string;
  runtime?: string;
  contentRating?: string;
  year?: number;
}): InfoFact[] {
  const join = (l?: string[]) =>
    (l ?? [])
      .map(x => x.trim())
      .filter(Boolean)
      .join(', ');
  return [
    {label: 'Cast', value: join(o.cast)},
    {label: 'Regia', value: join(o.directors)},
    {label: 'Ideata da', value: join(o.creators)},
    {label: 'Generi', value: join(o.genres)},
    {label: 'Rete', value: o.network ?? ''},
    {label: 'Stato', value: o.status ?? ''},
    {label: 'Durata', value: o.runtime ?? ''},
    {label: 'Classificazione', value: o.contentRating ?? ''},
    {label: 'Anno', value: o.year && o.year > 0 ? `${o.year}` : ''},
  ].filter(f => f.value);
}

export function PlotDialog({
  title,
  text,
  facts = [],
  onClose,
}: {
  title: string;
  text: string;
  facts?: InfoFact[];
  onClose: () => void;
}) {
  const {width: W, height: H} = useWindowDimensions();
  // Fading out after it closed (Presence): Back is for what's under it. The
  // traps go with it (like PluginNav's !inert): the caller's refocus lands
  // inside the fade, and with the traps still on it cannot leave the popup —
  // it is stranded on the node the unmount at POPUP_OUT_MS takes away.
  const leaving = usePresenceLeaving();
  const leavingRef = useRef(false);
  leavingRef.current = leaving;
  const keplerBack = useKeplerBackHandler();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const sub = keplerBack.addEventListener('hardwareBackPress', () => {
      if (leavingRef.current) {
        return false;
      }
      onCloseRef.current();
      return true;
    });
    return () => sub.remove();
  }, [keplerBack]);

  const scroll = useRef<ScrollView>(null);
  const offset = useRef(0);
  const box = useRef({view: 0, content: 0});
  const [scrollable, setScrollable] = useState(false);
  const measure = () => setScrollable(box.current.content - box.current.view > 1);
  const step = H * 0.12;
  // Registered once: kepler re-subscribes the native listener whenever the
  // handler identity changes (as in PlayerScreen).
  const keyHandler = useRef<Parameters<typeof useTVEventHandler>[0]>(() => {});
  keyHandler.current = evt => {
    if (evt.eventKeyAction === 1 || (evt.eventType !== 'down' && evt.eventType !== 'up')) {
      return;
    }
    const max = Math.max(0, box.current.content - box.current.view);
    offset.current = Math.max(0, Math.min(max, offset.current + (evt.eventType === 'down' ? step : -step)));
    scroll.current?.scrollTo({y: offset.current, animated: true});
  };
  useTVEventHandler(useCallback(evt => keyHandler.current(evt), []));

  const k = H / 1080;
  const bodyFs = popupFs(H, 15, 22);
  const factFs = popupFs(H, 14, 20);
  return (
    <PopIn style={ps.scrim}>
      <TVFocusGuideView
        style={[ps.card, {width: W * 0.62, maxHeight: H - 2 * H * (40 / 1080)}]}
        trapFocusLeft={!leaving}
        trapFocusRight={!leaving}
        trapFocusUp={!leaving}
        trapFocusDown={!leaving}>
        <ScrollView
          ref={scroll}
          scrollEnabled={false}
          style={ps.flexible}
          showsVerticalScrollIndicator={false}
          onLayout={e => {
            box.current.view = e.nativeEvent.layout.height;
            measure();
          }}
          onContentSizeChange={(_, h) => {
            box.current.content = h;
            measure();
          }}>
          <View style={[ps.headInfo, {padding: 24 * k, paddingBottom: 20 * k}]}>
            <Text style={[ps.title, {fontSize: popupFs(H, 22, 28)}]} numberOfLines={2}>
              {title}
            </Text>
          </View>
          {text ? (
            <Section title="TRAMA">
              <Text style={[ps.plot, {fontSize: bodyFs, lineHeight: bodyFs * 1.65}]}>{text}</Text>
            </Section>
          ) : null}
          {facts.map(f => (
            <Section key={f.label} title={f.label.toUpperCase()}>
              <Text style={[ps.cast, {fontSize: factFs, lineHeight: factFs * 1.5}]}>{f.value}</Text>
            </Section>
          ))}
          <View style={{height: 24 * k}} />
        </ScrollView>
        <CloseBar onClose={onClose} hint={scrollable} />
      </TVFocusGuideView>
    </PopIn>
  );
}
