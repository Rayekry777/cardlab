import type { ExperienceCard } from '../experience/types';
import { materialOf } from '../render/material';
import { fullMask, stockFoil, simulatedPlating } from '../experience/nba-foil';
import release from '../hobby/data/v1.json';

export { fullMask, stockFoil };

const xml = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const svg = (body: string) =>
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 700 980" width="2100" height="2940">' +
      body +
      '</svg>',
  );
const groups = Object.keys(release.groups);
const colors = [
  '#a6bdce',
  '#ffd32c',
  '#86c4e3',
  '#f19a42',
  '#96f598',
  '#fe485e',
  '#79e4e2',
  '#baf14a',
  '#f99850',
  '#ed6542',
  '#95b4fa',
  '#f6c461',
  '#e76f9f',
  '#bb8dff',
  '#6fdbfc',
  '#c4a4ff',
  '#77dae9',
  '#fed37d',
  '#c9b499',
  '#d6ecfc',
  '#c4f4fc',
  '#fac45a',
  '#bef398',
  '#fdb1a8',
  '#ffc060',
  '#f9de8b',
];
const names = [
  'Base',
  'Youthquake',
  'Sleek',
  'Destiny',
  'Instinct',
  'Voices',
  'Loading',
  'Rising',
  'Tall Tales',
  'Clutch',
  'X & O',
  'Rock Stars',
  'Let’s go',
  'Ultra Violet',
  'Rookies',
  'Helix',
  'Variation',
  'Finals',
  'Autograph',
  'Rookie Ink',
  'Sky Write',
  'Issue',
  'Next Stop',
  'Signature',
  'Logoman',
  'Logoman II',
];
export const templates = groups.map((group, i) => ({
  group,
  name: names[i],
  color: colors[i],
  motif: [0, 3, 1, 2, 0, 4, 5, 3, 1, 2, 5, 0, 3, 1, 4, 2, 1, 0, 2, 4, 1, 0, 3, 5, 2, 1][i],
}));
export const seriesByVariant = new Map(release.events.map((e) => [e.id, e.group]));
const repeat = (n: number, fn: (i: number) => string) =>
  Array.from({ length: n }, (_, i) => fn(i)).join('');
/** Original sample artwork for a new, empty project. */
function basketball() {
  return `<defs><radialGradient id="ball" cx=".33" cy=".23" r=".75"><stop stop-color="#f4ffdb"/><stop offset=".23" stop-color="#97edff"/><stop offset=".5" stop-color="#bc8aff"/><stop offset=".79" stop-color="#6632c7"/><stop offset=".96" stop-color="#2c1858"/><stop offset="1" stop-color="#fbbaff"/></radialGradient><clipPath id="sphere"><circle r="193"/></clipPath><pattern id="leather" width="7" height="6" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="2.3" fill="#331744" opacity=".24"/></pattern></defs>
 <ellipse cx="350" cy="734" rx="154" ry="14" fill="#06091a" opacity=".65"/>
 <g transform="translate(350 504) rotate(-29)"><circle r="193" fill="url(#ball)"/><circle r="193" fill="url(#leather)"/><g fill="none" stroke="#12122f" stroke-width="9" clip-path="url(#sphere)"><path d="M-200 4Q0 -52 200 4M15 -205C-83 -85 -82 112 15 207M-160 -151C-114 -97 -15 -100 66 -107S173 -90 191 -44M-174 106C-83 67 -22 91 47 109Q126 132 189 77"/></g>
 <ellipse rx="282" ry="47" fill="none" stroke="#c8f9ff" stroke-width="2" stroke-dasharray="855 845" stroke-dashoffset="-20"/><circle cx="-267" cy="15" r="9" fill="#e2ffb3"/></g>`;
}
export function background(index: number, color: string, sample = false) {
  const t = templates[index] ?? templates[0];
  const motif = [
    () =>
      repeat(
        25,
        (i) =>
          '<circle cx="350" cy="448" r="' +
          (98 + 18 * i) +
          '" stroke-width="' +
          (i % 4 === 0 ? 6 : 1) +
          '"/>',
      ),
    () =>
      repeat(
        25,
        (i) =>
          '<path d="M-100 ' +
          i * 52 +
          'L800 ' +
          (i * 52 - 550) +
          '" stroke-width="' +
          (i % 3 === 0 ? 19 : 2) +
          '"/>',
      ),
    () =>
      repeat(
        26,
        (i) =>
          '<ellipse cx="350" cy="462" rx="182" ry="435" transform="rotate(' +
          i * 7 +
          ' 350 462)"/>',
      ),
    () =>
      repeat(
        28,
        (i) =>
          '<path d="M350 470L320 -200H367Z" transform="rotate(' +
          (i * 360) / 28 +
          ' 350 470)" fill="' +
          color +
          '" opacity=".35"/>',
      ),
    () =>
      repeat(
        45,
        (i) =>
          '<path d="M' +
          i * 16 +
          ' 470v' +
          (Math.sin(i * 4) * 230 + 90) +
          '" stroke-width="10" stroke-linecap="round"/>',
      ),
    () =>
      '<path d="M0 0H700V980H0Z" fill="url(#grid)"/>' +
      repeat(
        8,
        (i) => '<path d="M' + (40 + i * 86) + ' 350v240" stroke-width="40" opacity=".22"/>',
      ),
  ][t.motif]();
  return svg(
    `<defs><radialGradient id="bg" cx=".55" cy=".38" r=".78"><stop stop-color="${color}"/><stop offset=".72" stop-color="#131d35"/><stop offset="1" stop-color="#060b17"/></radialGradient><pattern id="grid" width="52" height="52" patternUnits="userSpaceOnUse"><path d="M0 0H52V52H0Z" stroke="${color}" fill="none"/></pattern></defs><rect width="700" height="980" rx="12" fill="url(#bg)"/><g fill="none" stroke="${color}" opacity=".56" stroke-width="2">${motif}</g><g transform="rotate(${index % 2 ? -9 : 0} 350 235)"><text x="350" y="286" font-size="186" fill="#ffffff" opacity=".48" text-anchor="middle" font-family="Arial" font-weight="1000" font-style="italic" textLength="650" lengthAdjust="spacingAndGlyphs">${xml(t.name.toUpperCase())}</text></g>${sample ? basketball() : ''}<path fill="none" stroke="${color}" stroke-width="5" d="M18 18H682V962H18Z"/>`,
  );
}
export function reversePlate(
  index: number,
  name: string,
  caption: string,
  number: string,
  color: string,
) {
  const t = templates[index] ?? templates[0];
  const title = xml(name.toUpperCase());
  return svg(`<defs><linearGradient id="stock" x2=".85" y2="1"><stop stop-color="#22304b"/><stop offset="1" stop-color="#090d16"/></linearGradient></defs><rect width="700" height="980" rx="12" fill="url(#stock)"/>
 <g fill="none" stroke="${color}"><rect x="25" y="25" width="650" height="930" rx="10" stroke-width="3"/>
 <path d="M66 126H634 M66 746H634 M66 833H634"/>
 <g transform="translate(350 372)" opacity=".7">${repeat(32, (i) => '<ellipse rx="186" ry="98" transform="rotate(' + i * 5.625 + ')"/>')}</g></g>
 <g fill="${color}" font-family="Arial,sans-serif"><text x="68" y="88" letter-spacing="6" font-size="24">CARDLAB</text><text x="630" y="88" font-size="29" text-anchor="end">#${xml(number)}</text>
 <g text-anchor="middle"><text x="350" y="405" fill="#fff" font-size="105" font-style="italic" font-weight="900">CL</text>
 <text x="350" y="674" fill="#fff" font-size="60" font-weight="900" textLength="${Math.max(55, Math.min(name.length * 36, 562))}" lengthAdjust="spacingAndGlyphs">${title}</text>
 <text x="350" y="801" font-size="${Math.min(28, 920 / (caption.length + 1))}">${xml(caption.toUpperCase())}</text>
 <text x="350" y="907" font-size="19" letter-spacing="4">PRIVATE PRINT / ${xml(t.name.toUpperCase())}</text></g></g>`);
}
export function plate(
  index: number,
  name: string,
  subtitle: string,
  num: string,
  color: string,
  offset = 0,
  temporary = false,
) {
  const signature = index >= 18 && index <= 23;
  const signatureLine = temporary
    ? '<text x="343" y="755" text-anchor="middle" font-size="32" font-weight="700" fill="#162033">签名原图待补</text>'
    : '<text x="350" y="752" text-anchor="middle" letter-spacing="4" font-size="19" fill="#394154">SIGNATURE SERIES</text>';
  const width = Math.min(578, name.length * 35);
  return svg(
    `<defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="#090e1a" stop-opacity="0"/><stop offset="${temporary && signature ? 0.46 : 0.69}" stop-color="#070e1d" stop-opacity="${temporary && signature ? 1 : 0.97}"/></linearGradient></defs><path fill="url(#fade)" d="M0 573H700V980H0Z"/><g font-family="Arial,sans-serif" fill="#fff"><text x="43" y="69" font-size="26" font-weight="900" letter-spacing="4">CL  /  ${xml(num)}</text><g transform="translate(0 ${offset})">${signature ? '<path d="M44 714H656L640 771H28Z" fill="#f0efdc"/>' + signatureLine : ''}<path d="M42 811H658" stroke="${color}" stroke-width="4"/><text x="350" y="${temporary && name.length > 18 ? 880 : 886}" textLength="${Math.max(56, width)}" lengthAdjust="spacingAndGlyphs" font-size="${temporary && name.length > 18 ? 53 : 72}" text-anchor="middle" font-style="italic" font-weight="900">${xml(name.toUpperCase())}</text><text x="350" y="938" text-anchor="middle" font-size="${Math.min(temporary ? 29 : 25, 890 / (subtitle.length + 1))}" fill="${color}" letter-spacing="2">${xml(subtitle.toUpperCase())}</text></g></g>`,
  );
}
export function simulated(c: ExperienceCard, base?: ExperienceCard): ExperienceCard {
  if (c.frontUrl || !base?.frontUrl || base.name !== c.name || base.team !== c.team) return c;
  const group = seriesByVariant.get(c.id.split(':')[0]);
  if (!group) return c;
  const t = groups.indexOf(group);
  const source = base.frontPrintUrl ?? base.galleryPreviewUrl ?? base.frontUrl;
  const seriesMaster =
    t > 0 && c.number === base.number && seriesByVariant.get(base.id.split(':')[0]) === group;
  if (t === 0 || seriesMaster) {
    if (
      c.number !== base.number ||
      (!seriesMaster && base.id !== 'base:' + c.number) ||
      c.id.split(':')[1] !== c.number
    )
      return c;
    return {
      ...c,
      derivedVisual: true,
      imageKind: 'parallel',
      sourceId: base.id,
      masterUrl: base.masterUrl,
      frontUrl: base.frontUrl,
      frontPrintUrl: base.frontPrintUrl,
      thumbnailUrl: base.thumbnailUrl,
      galleryPreviewUrl: base.galleryPreviewUrl,
      galleryTileUrl: base.galleryTileUrl,
      width: base.width,
      height: base.height,
      inkMaskUrl: base.inkMaskUrl,
      foilMaskUrl:
        base.foilMaskUrl ??
        (t === 0
          ? base.width && base.height && base.width > base.height
            ? simulatedPlating.landscape
            : simulatedPlating.portrait
          : stockFoil),
      photographedGlare: base.photographedGlare,
      sourceUrl: base.sourceUrl,
      finish: materialOf(c),
    };
  }
  if (t < 0 || !base.inkMaskUrl) return c;
  const mat = materialOf(c),
    color = mat.kind >= 3 ? mat.tint : templates[t].color;
  const bg = background(t, color);
  return {
    ...c,
    derivedVisual: true,
    imageKind: 'template',
    sourceId: base.id,
    layerPreviewUrl: base.galleryTileUrl ?? base.thumbnailUrl,
    layerMasterUrl: base.masterUrl,
    frontUrl: bg,
    thumbnailUrl: bg,
    layerUrl: source,
    layerMask: base.inkMaskUrl,
    overlayUrl: plate(t, c.name, c.subtitle, c.number, color, 0, true),
    // Leave headroom above the lettering. Anchor the player to the
    // caption so the extraction never collides with the series number.
    transform:
      t === 5
        ? { x: 0, y: 4.5, zoom: 0.93 }
        : t >= 18 && t <= 23
          ? { x: 0, y: 3.5, zoom: 0.93 }
          : undefined,
    foilMaskUrl: fullMask,
    finish: { ...mat, tint: color, depth: 0.78, kind: mat.kind || 2 },
    width: 2100,
    height: 2940,
  };
}
