import release from '../hobby/data/v1.json';
import type { ExperienceCard } from '../experience/types';
import { seriesByVariant } from './templates';

export type ListedFace = ExperienceCard & { team: string };
export function* checklist(): Generator<ListedFace> {
  const groups = release.groups as Record<string, Record<string, (string | boolean | null)[]>>;
  for (const e of release.events) {
    if (!e.group) continue;
    for (const [number, [name, team]] of Object.entries(groups[e.group] ?? {})) {
      yield {
        id: e.id + ':' + number,
        number,
        name: String(name),
        team: String(team ?? ''),
        subtitle: e.label.replace(/Refrators|Refactors/g, 'Refractors'),
        material: /prism|superfractor/.test(e.id)
          ? 'prism'
          : /fractor|speckle/.test(e.id)
            ? 'refractor'
            : 'chrome',
      };
    }
  }
}
export function sameSeries(c: ExperienceCard, source: ExperienceCard) {
  const series = seriesByVariant.get(c.id.split(':')[0]);
  return (
    !!series &&
    series === seriesByVariant.get(source.id.split(':')[0]) &&
    c.number === source.number &&
    source.name === c.name &&
    (source.team ?? '') === (c.team ?? '')
  );
}
// A series match permits a labelled mock-up. It is not proof of identical artwork.
export function referenceKey(c: ExperienceCard) {
  const series = seriesByVariant.get(c.id.split(':')[0]);
  return JSON.stringify([series, c.number, c.name, c.team ?? '']);
}
export function describeSide(c: ExperienceCard, back: boolean) {
  if (back ? c.backSimulated : c.derivedVisual) return '临时模拟';
  if (!(back ? c.backUrl : c.frontUrl)) return '待补图';
  if (!back && c.imageKind === 'product-promotion') return '宣传图';
  if ((back ? c.backArt : c.frontArt)?.treatment === 'ai-restored') return 'AI 修复';
  return '实拍校正';
}
