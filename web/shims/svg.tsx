// SvgXml on the web build: the markup as an <img> data URL (the app only
// draws whole SVG strings: icons, plugin logos, avatars). `color` fills
// currentColor, as react-native-svg does.
import React from 'react';
import {Image, ImageStyle, StyleProp} from 'react-native';

export function SvgXml({
  xml,
  width,
  height,
  color,
  style,
}: {
  xml: string | null;
  width?: number | string;
  height?: number | string;
  color?: string;
  fill?: string;
  style?: StyleProp<ImageStyle>;
}) {
  if (!xml) {
    return null;
  }
  // A translucent colour (the nav's dimmed plugin icons) goes on the whole
  // picture, not on every shape: logos built from overlapping shapes (the
  // VIX ones) came out greyer than the rest where shapes stack.
  let fill = color;
  let opacity: number | undefined;
  const m = color && /^rgba\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)$/.exec(color);
  if (m) {
    fill = `rgb(${m[1]},${m[2]},${m[3]})`;
    opacity = Number(m[4]);
  }
  let src = fill ? xml.replace(/currentColor/g, fill) : xml;
  if (!/xmlns=/.test(src)) {
    src = src.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  const uri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(src);
  return (
    <Image source={{uri}} style={[{width: width as any, height: height as any, opacity}, style]} resizeMode="contain" />
  );
}
