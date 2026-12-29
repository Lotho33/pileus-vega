// A plugin's SVG icon painted in one color, like pileus-player's
// SvgPicture with ColorFilter.mode(color, BlendMode.srcIn): every painted
// shape takes the text color, shapes and transparency stay. SvgXml's `color`
// alone only reaches `currentColor`, so an icon with its own colors (or a
// gradient) kept them.

const PAINT = /(\b(?:fill|stroke|stop-color|color)\s*=\s*)(["'])(?!\s*none\b)[^"']*\2/gi;
const STYLE_PAINT = /(\b(?:fill|stroke|stop-color|color)\s*:\s*)(?!\s*none\b)[^;"']+/gi;

/**
 * The drawing with some air around it, `pad` of its side on each: some logos
 * reach the very edge of their viewBox (a line's round end even past it), and
 * the image's box shaved them there.
 */
export function padSvg(xml: string, pad: number): string {
  const tag = /<svg\b[^>]*>/i.exec(xml)?.[0];
  if (!tag) {
    return xml;
  }
  const attr = (n: string) => new RegExp(`\\s${n}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1] ?? '';
  const w = parseFloat(attr('width'));
  const h = parseFloat(attr('height'));
  const given = attr('viewBox');
  const box = given
    ? given
        .trim()
        .split(/[\s,]+/)
        .map(Number)
    : [0, 0, w, h];
  if (box.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0) {
    return xml;
  }
  const d = Math.max(box[2], box[3]) * pad;
  const wider = `viewBox="${box[0] - d} ${box[1] - d} ${box[2] + 2 * d} ${box[3] + 2 * d}"`;
  const out = given ? tag.replace(/viewBox\s*=\s*["'][^"']*["']/i, wider) : tag.replace(/<svg\b/i, `<svg ${wider}`);
  const [x, y, bw, bh] = [box[0] - d, box[1] - d, box[2] + 2 * d, box[3] + 2 * d];
  return wideMasks(xml.replace(tag, out), x, y, bw, bh);
}

/**
 * Masks that reach the whole drawing. Vega cuts what is masked at the outline
 * of its shapes, without the thickness of their lines: a logo drawn with
 * strokes under a mask lost half a line on every side.
 */
function wideMasks(xml: string, x: number, y: number, w: number, h: number): string {
  const area = `x="${x}" y="${y}" width="${w}" height="${h}"`;
  return xml.replace(/<mask\b([^>]*)>/gi, (m, attrs: string) =>
    /\s(?:x|y|width|height|maskUnits)\s*=/i.test(attrs) ? m : `<mask${attrs} maskUnits="userSpaceOnUse" ${area}>`,
  );
}

export function monochromeSvg(xml: string): string {
  const out = xml
    .replace(PAINT, (_m, attr: string, q: string) => `${attr}${q}currentColor${q}`)
    .replace(STYLE_PAINT, (_m, prop: string) => `${prop}currentColor`);
  // Shapes with no fill of their own default to black: inherit instead.
  return out.replace(/<svg\b([^>]*)>/i, (m, attrs: string) =>
    /\bfill\s*=/.test(attrs) ? m : `<svg${attrs} fill="currentColor">`,
  );
}
