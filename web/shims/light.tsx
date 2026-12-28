// View, Text and Image without react-native-web's machinery, for the common
// case. RNW's View carries three effects, a dozen touch-responder props and a
// pass over some ninety prop names; on the 2018 Samsung that was about 0.5 ms
// a View, hundreds of them per row of the home: more than half of all the
// JavaScript of a ↑/↓. A View with only the props below becomes its <div> at
// once, with the very same classes; anything else still goes through RNW.
import React, {useContext} from 'react';
import * as RNW from 'react-native-web';
import TextAncestorContext from 'react-native-web/dist/exports/Text/TextAncestorContext';

const {StyleSheet} = RNW;
/** What a style becomes: [className, inline style]. */
const resolve = StyleSheet as unknown as (style: unknown, o: {writingDirection: 'ltr'}) => [string, object | undefined];
const LTR = {writingDirection: 'ltr'} as const;

// react-native-web/dist/exports/View and /Text, word for word ($raw: the
// whole style is one class, under the atomic ones).
const styles = StyleSheet.create({
  view$raw: {
    alignContent: 'flex-start',
    alignItems: 'stretch',
    backgroundColor: 'transparent',
    border: '0 solid black',
    boxSizing: 'border-box',
    display: 'flex',
    flexBasis: 'auto',
    flexDirection: 'column',
    flexShrink: 0,
    listStyle: 'none',
    margin: 0,
    minHeight: 0,
    minWidth: 0,
    padding: 0,
    position: 'relative',
    textDecoration: 'none',
    zIndex: 0,
  },
  text$raw: {
    backgroundColor: 'transparent',
    border: '0 solid black',
    boxSizing: 'border-box',
    color: 'black',
    display: 'inline',
    font: '14px System',
    listStyle: 'none',
    margin: 0,
    padding: 0,
    position: 'relative',
    textAlign: 'start',
    textDecoration: 'none',
    whiteSpace: 'pre-wrap',
    wordWrap: 'break-word',
  },
  oneLine: {
    maxWidth: '100%',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    wordWrap: 'normal',
  },
  // `clip` isn't known to Chrome 56: the text ran on past its lines.
  lines: {
    display: '-webkit-box',
    maxWidth: '100%',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    WebkitBoxOrient: 'vertical',
  },
} as any) as Record<string, any>;
const pointer = StyleSheet.create({
  auto: {pointerEvents: 'auto'},
  'box-none': {pointerEvents: 'box-none'},
  'box-only': {pointerEvents: 'box-only'},
  none: {pointerEvents: 'none'},
} as any) as Record<string, any>;

/** Props with nothing to say to a <div> on a TV. */
const DROPPED: Record<string, true> = {
  collapsable: true,
  needsOffscreenAlphaCompositing: true,
  renderToHardwareTextureAndroid: true,
  removeClippedSubviews: true,
  ellipsizeMode: true,
  allowFontScaling: true,
};
const VIEW: Record<string, true> = {
  children: true,
  style: true,
  pointerEvents: true,
  testID: true,
  onKeyDown: true,
  dataSet: true,
};
const TEXT: Record<string, true> = {children: true, style: true, numberOfLines: true, testID: true};

function only(props: any, known: Record<string, true>): boolean {
  for (const k in props) {
    if (!known[k] && !DROPPED[k] && props[k] !== undefined) {
      return false;
    }
  }
  return true;
}

/**
 * Which of the two a View is mustn't change while it's on screen: its whole
 * content would be built anew. So whatever the app switches on a mounted View
 * (pointerEvents, dataSet) belongs in VIEW.
 */
export function isLightView(props: any): boolean {
  return only(props, VIEW);
}

/** The <div> of a View with only [VIEW] props. */
export function lightView(props: any, ref: any, style: any, children: React.ReactNode) {
  const [className, inline] = resolve(
    [styles.view$raw, style, props.pointerEvents && pointer[props.pointerEvents]],
    LTR,
  );
  const data: Record<string, string> = {};
  for (const k in props.dataSet) {
    data[`data-${k.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`] = props.dataSet[k];
  }
  return (
    <div
      {...data}
      ref={ref}
      className={className}
      style={inline as any}
      data-testid={props.testID}
      onKeyDown={props.onKeyDown}>
      {children}
    </div>
  );
}

const plain = (c: React.ReactNode): boolean =>
  c == null || typeof c !== 'object' || (Array.isArray(c) && c.every(plain));

export function isLightText(props: any): boolean {
  return only(props, TEXT) && plain(props.children);
}

/** A Text with only words in it. Inside another Text (a coloured part of a
 *  line) it's RNW's business. */
export const LightText = React.forwardRef<any, any>(function LightText(props, ref) {
  if (useContext(TextAncestorContext as React.Context<boolean>)) {
    return <RNW.Text {...props} ref={ref} />;
  }
  const n = props.numberOfLines;
  const [className, inline] = resolve(
    [styles.text$raw, n === 1 && styles.oneLine, n > 1 && styles.lines, props.style, n > 1 && {WebkitLineClamp: n}],
    LTR,
  );
  return (
    <div ref={ref} dir="auto" className={className} style={inline as any} data-testid={props.testID}>
      {props.children}
    </div>
  );
});

/** An <img>, its style resolved without RNW's pass over every prop name. */
export function lightImg(ref: any, style: any, rest: Record<string, unknown>) {
  const [className, inline] = resolve(style, LTR);
  return <img {...(rest as any)} ref={ref} className={className} style={inline as any} />;
}
