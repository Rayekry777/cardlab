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
    gold: '#ffaa31',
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
    gloss: kind ? 0.95 : 0.67,
    roughness: kind ? 0.27 : 0.48,
    relief: 0.62,
    depth: 0,
    tint:
      v
        .split('-')
        .map((k) => ink[k])
        .find(Boolean) ?? '#c5defc',
  };
}
