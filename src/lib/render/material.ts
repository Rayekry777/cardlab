import type { ExperienceCard } from '../experience/types';
export const finishes = [
  '印刷覆膜',
  '银折',
  '棱镜折',
  '波浪折',
  '金折',
  '超级折射',
  '碎冰',
] as const;
export type Finish = {
  kind: number;
  gloss: number;
  roughness: number;
  relief: number;
  depth: number;
  tint: string;
};
export function materialOf(c: Pick<ExperienceCard, 'id' | 'material' | 'finish'>): Finish {
  if (c.finish) return c.finish;
  const v = c.id.split(':')[0];
  const kind = v.includes('superfractor')
    ? 5
    : v.includes('gold')
      ? 4
      : v.includes('wave')
        ? 3
        : v.includes('frozen')
          ? 6
          : c.material === 'prism'
            ? 2
            : c.material === 'refractor'
              ? 1
              : 0;
  const ink: Record<string, string> = {
    gold: '#efaf46',
    superfractor: '#ffd77e',
    blacklight: '#a389ff',
    raywave: '#c2d6ea',
    orangeade: '#fea849',
    blue: '#338dff',
    red: '#ff345a',
    teal: '#00dfcd',
    aqua: '#38cce5',
    magenta: '#ff42bf',
    orange: '#ff8930',
    purple: '#ac74ff',
    yellow: '#fce445',
    black: '#383547',
    green: '#26dd89',
  };
  return {
    kind,
    gloss: kind === 5 ? 0.95 : kind ? 0.84 : 0.55,
    roughness: [0.54, 0.26, 0.23, 0.31, 0.32, 0.18, 0.39][kind],
    relief: [0.1, 0.21, 0.53, 0.44, 0.35, 0.72, 0.57][kind],
    depth: 0,
    tint:
      v
        .split('-')
        .map((k) => ink[k])
        .find(Boolean) ?? '#c5defc',
  };
}
