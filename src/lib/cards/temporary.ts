import type { ExperienceCard } from '../experience/types';
import { seriesByVariant, templates } from './templates';
import { materialOf } from '../render/material';

// Only verified checklist fields. Editorial placeholders never imitate an autograph or certificate.
const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const cache = new Map<string, string>();
// Treat wide letters, initials and CJK independently. Keep long names and
// edition titles readable at collection size by breaking at a word boundary.
function advance(s: string) {
  return [...s].reduce(
    (total, ch) =>
      total +
      (/[\u3000-\u9fff]/.test(ch)
        ? 1
        : /[ .,'ilI-]/.test(ch)
          ? 0.34
          : /[MWmw]/.test(ch)
            ? 0.94
            : /[a-z]/.test(ch)
              ? 0.59
              : 0.74),
    0,
  );
}
function balanced(s: string, limit: number) {
  if (advance(s) <= limit) return [s];
  const words = s.split(' ');
  let best = [s];
  let width = advance(s);
  for (let i = 1; i < words.length; i++) {
    const lines = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const longest = Math.max(...lines.map(advance));
    if (longest < width) {
      best = lines;
      width = longest;
    }
  }
  return best;
}
function plate(c: ExperienceCard, side: 'front' | 'back') {
  const group = seriesByVariant.get(c.id.split(':')[0]);
  const index = Math.max(
    0,
    templates.findIndex((t) => t.group === group),
  );
  const template = templates[index];
  const color = materialOf(c).tint === '#c5defc' ? template.color : materialOf(c).tint;
  const key = JSON.stringify([c.id, side, c.name, c.subtitle, c.team, c.number, index, color]);
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }

  const label = (
    s: string,
    x: number,
    y: number,
    size: number,
    width: number,
    fill = '#e9ece8',
    weight = 600,
  ) =>
    '<text x="' +
    x +
    '" y="' +
    y +
    '" fill="' +
    fill +
    '" font-size="' +
    Math.min(size, Math.floor(width / Math.max(1, advance(s)))) +
    '" font-weight="' +
    weight +
    '">' +
    escape(s) +
    '</text>';
  const back = side === 'back';
  const names = balanced(c.name.toUpperCase(), 12.8);
  const captions = balanced(c.subtitle, 18.4);
  const missing = back
    ? '卡背待补图'
    : group === 'base-card-variations'
      ? '异图待补'
      : index >= 18 && index <= 23
        ? '签名图待补'
        : '正面待补图';
  const initial = c.name
    .split(' ')
    .slice(0, 2)
    .map((s) => s[0])
    .join('')
    .toUpperCase();
  // An unverified side is a clearly labelled collector index, never a guessed photograph.
  // Keep the guilloche paths shared inside the SVG rather than baking a bitmap per player.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2100" height="2940" viewBox="0 0 700 980" font-family="Arial,sans-serif">
  <defs>
    <linearGradient id="metal" x2=".94" y2=".3"><stop stop-color="${color}"/><stop offset=".23" stop-color="#fff9de"/><stop offset=".48" stop-color="${color}"/><stop offset=".84" stop-color="#ffffed"/><stop offset="1" stop-color="${color}"/></linearGradient>
    <radialGradient id="base" cx=".5" cy=".28" r=".8"><stop stop-color="#20384b"/><stop offset=".65" stop-color="#0b1927"/><stop offset="1" stop-color="#080f19"/></radialGradient>
    <pattern id="mesh" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M0 8L8 0" stroke="${color}" stroke-width=".7"/></pattern>
    <pattern id="ticks" width="9" height="10" patternUnits="userSpaceOnUse"><path d="M3 0V10" stroke="${color}" stroke-width="2"/></pattern>
    <g id="grain" stroke="url(#metal)" fill="none"><ellipse rx="174" ry="88" stroke-width="1.1"/><ellipse rx="167" ry="83" stroke-width=".55"/></g>
    <g id="rosette">${Array.from({ length: 12 }, (_, i) => `<use href="#grain" transform="rotate(${i * 15})"/>`).join('')}</g>
  </defs>
  <rect width="700" height="980" fill="url(#base)"/>
  <rect width="700" height="980" fill="url(#mesh)" opacity=".2"/>
  <g stroke="url(#metal)" fill="none">
    <rect x="25" y="25" width="650" height="930" rx="15" stroke-width="2"/>
    <rect x="33" y="33" width="634" height="914" rx="9" opacity=".48"/>
    <path d="M64 129H636 M64 729H636M64 853H636" opacity=".68"/>
    <path d="M44 158V48H153M44 886V932H153M656 158V48H547M656 886V932H547" stroke-width="3"/>
  </g>
  ${label('CARDLAB', 66, 103, 37, 212, 'url(#metal)', 900)}
  ${label('25–26', 282, 102, 29, 118, '#c0d3e1')}
  <g text-anchor="end">${label('#' + c.number, 635, 103, 34, 218)}</g>
  <g transform="translate(350 302) scale(.77)">
    <g opacity=".47"><use href="#rosette" transform="scale(1.18)"/><use href="#rosette" transform="rotate(7.5) scale(1.13)"/></g>
    <circle r="143" fill="#0b1b2b" stroke="url(#metal)" stroke-width="3"/>
    <circle r="133" fill="none" stroke="${color}" stroke-dasharray="1 5" stroke-width="9"/>
    <g stroke="url(#metal)" stroke-width="5" fill="none" transform="rotate(-29)" opacity="${back ? 0.96 : 0.27}">
      <circle r="112"/><path d="M-112 0H112 M0 -112V112 M-69 -88Q8 0 -69 88 M69 -88Q-8 0 69 88"/>
    </g>
    ${back ? '' : `<g text-anchor="middle">${label(initial, 0, 36, 108, 184, '#fff9eb', 900)}</g>`}
  </g>
  <g text-anchor="middle">
    ${label(template.name.toUpperCase(), 350, 502, 33, 544, 'url(#metal)', 800)}
    ${names.map((name, i) => label(name, 350, names.length === 1 ? 603 : 570 + i * 57, names.length === 1 ? 61 : 50, 572, '#fff9ef', 900)).join('')}
    ${label(c.team ?? '', 350, 691, 34, 559, '#d2e2ed')}
    ${captions.map((text, i) => label(text, 350, captions.length === 1 ? 803 : 780 + i * 40, 33, 566, '#f4f7fb', 700)).join('')}
    ${label('临时模拟 / ' + missing, 350, 912, 33, 396, '#f2f7fb')}
  </g><path fill="url(#ticks)" d="M74 886h77v30H74zM549 886h77v30H549z"/>
  </svg>`;
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  cache.set(key, url);
  if (cache.size > 144) cache.delete(cache.keys().next().value!);
  return url;
}
export function withTemporarySides(c: ExperienceCard): ExperienceCard {
  if (!seriesByVariant.has(c.id.split(':')[0])) return c;
  let result = c;
  if (!c.frontUrl) {
    const url = plate(c, 'front');
    result = {
      ...c,
      frontUrl: url,
      thumbnailUrl: url,
      derivedVisual: true,
      imageKind: 'record',
      width: 2100,
      height: 2940,
    };
  }
  if (!c.backUrl) {
    const url = plate(c, 'back');
    result = {
      ...result,
      backSimulated: true,
      backUrl: url,
      backThumbnailUrl: url,
      backWidth: 2100,
      backHeight: 2940,
    };
  }
  return result;
}
