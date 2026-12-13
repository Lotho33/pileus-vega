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
  let src = color ? xml.replace(/currentColor/g, color) : xml;
  if (!/xmlns=/.test(src)) {
    src = src.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  const uri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(src);
  return <Image source={{uri}} style={[{width: width as any, height: height as any}, style]} resizeMode="contain" />;
}
