// The whole plot of a title and everything else known about it (cast,
// direction, genres…), in a scrolling dialog ("Trama" on the details pages):
// there the plot and the cast are cut to a line or two and a Text can't take
// focus to scroll. ↑/↓ scroll, OK or Back close. Drawn like the home's
// "Dettagli" popup (MediaInfoPopup): same card, sections and centred
// "Chiudi" bar, so the app has one look for "read more".

import React, {useEffect, useRef, useState} from 'react';
import {ScrollView, useWindowDimensions, View} from 'react-native';
import {Text} from '../components/Text';
import {TVFocusGuideView, useKeplerBackHandler, useTVEventHandler} from '@amazon-devices/react-native-kepler';
import {CloseBar, popupStyles as ps, Section} from './MediaInfoPopup';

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
  const keplerBack = useKeplerBackHandler();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const sub = keplerBack.addEventListener('hardwareBackPress', () => {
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
  useTVEventHandler(evt => {
    if (evt.eventKeyAction === 1 || (evt.eventType !== 'down' && evt.eventType !== 'up')) {
      return;
    }
    const max = Math.max(0, box.current.content - box.current.view);
    offset.current = Math.max(0, Math.min(max, offset.current + (evt.eventType === 'down' ? step : -step)));
    scroll.current?.scrollTo({y: offset.current, animated: true});
  });

  const k = H / 1080;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const bodyFs = clamp(H * (15 / 1080), 11, 36);
  const factFs = clamp(H * (14 / 1080), 10, 34);
  return (
    <View style={ps.scrim}>
      <TVFocusGuideView
        style={[ps.card, {width: W * 0.62, maxHeight: H - 2 * H * (40 / 1080)}]}
        trapFocusLeft
        trapFocusRight
        trapFocusUp
        trapFocusDown>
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
            <Text style={[ps.title, {fontSize: clamp(H * (22 / 1080), 14, 52)}]} numberOfLines={2}>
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
    </View>
  );
}
