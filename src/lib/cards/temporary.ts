import type { ExperienceCard } from '../experience/types';
import { seriesByVariant, templates } from './templates';
import { materialOf } from '../render/material';

// Only verified checklist fields. Editorial placeholders never imitate an autograph or certificate.
const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const cache = new Map<string, string>();
function plate(c: ExperienceCard, side: 'front' | 'back') {
  const group = seriesByVariant.get(c.id.split(':')[0]);
  const index = Math.max(
    0,
    templates.findIndex((t) => t.group === group),
  );
  const template = templates[index];
  const key = JSON.stringify([c.id, side, c.name, c.subtitle, c.team, c.number, index]);
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  const color = materialOf(c).tint === '#c5defc' ? template.color : materialOf(c).tint;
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
    Math.min(size, Math.floor(width / Math.max(1, s.length * 0.67))) +
    '" font-weight="' +
    weight +
    '">' +
    escape(s) +
    '</text>';
  const back = side === 'back';
  const ring = Array.from(
    { length: 32 },
    (_, i) =>
      `<ellipse cx="350" cy="386" rx="${116 + index * 1.6}" ry="222" transform="rotate(${(i * 180) / 32} 350 386)"/>`,
  ).join('');
  const initial = c.name
    .split(' ')
    .slice(0, 2)
    .map((s) => s[0])
    .join('')
    .toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2100" height="2940" viewBox="0 0 700 980" font-family="Arial,sans-serif">
 <defs><linearGradient id="stock" x2=".65" y2="1"><stop stop-color="#202837"/><stop offset="1" stop-color="#070c14"/></linearGradient>
 <linearGradient id="rule"><stop stop-color="${color}"/><stop offset=".52" stop-color="#faf7eb"/><stop offset="1" stop-color="${color}"/></linearGradient></defs>
 <rect width="700" height="980" fill="url(#stock)"/><rect x="22" y="22" width="656" height="936" fill="none" stroke="url(#rule)" stroke-width="3"/>
 <path d="M55 128H645 M55 776H645 M55 869H645" stroke="${color}"/>
 ${label('CL  /  25–26', 55, 94, 31, 260, color, 900)}
 <g text-anchor="end">${label('#' + c.number, 645, 94, 34, 275)}</g>
 <g fill="none" stroke="${color}" stroke-width="1.4" opacity="${back ? 0.19 : 0.54}">${ring}</g>
 <g text-anchor="middle">${back ? label(template.name.toUpperCase(), 350, 318, 56, 530, color, 900) + label(c.name.toUpperCase(), 350, 418, 52, 575) + label(c.team ?? '', 350, 477, 30, 545) + label('2025–26    /    HOBBY', 350, 569, 22, 490, color) : label(initial, 350, 462, 220, 438, '#fff', 900)}
 ${label(back ? 'EDITION' : c.name.toUpperCase(), 350, 709, back ? 24 : 46, 570, color, 800)}
 ${label(c.subtitle, 350, 831, 29, 580)}
 ${label('临时模拟   /   ' + (back ? '卡背' : '正面') + '待补图', 350, 924, 23, 555, '#c6cbd5')}</g></svg>`;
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
