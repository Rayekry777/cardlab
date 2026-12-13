import type { OpeningCard, CardFaceState } from '../domain';
import { hobbyPrintRun } from '../hobby/print-runs';
import release from '../hobby/data/v1.json';
const rates = new Map(
  release.events.map((e) => {
    const [n, p] = e.ratio.split(':').map(Number);
    return [e.id, p / n];
  }),
);
export const levels = ['直接展示', '稀有', '限量', '签字', '典藏'];
export type Rules = { threshold: number; override: Record<string, number> };
export function rules(): Rules {
  try {
    const r = JSON.parse(localStorage.getItem('cardlab:show') || '{}');
    if (r.threshold > 0 && r.override && typeof r.override === 'object') return r;
  } catch {
    /* default rules */
  }
  return { threshold: 20, override: {} };
}
export function revealTier(variant: string, r: Rules) {
  const override = r.override[variant];
  if (Number.isInteger(override) && override >= 0 && override < levels.length) return override;
  const run = hobbyPrintRun(variant)?.count;
  if (run === 1) return 4;
  if (/signature|autograph|gold-logoman-ii/.test(variant)) return 3;
  if (run) return 2;
  return (rates.get(variant) ?? 0) >= r.threshold ? 1 : 0;
}
export function initialReveal(cards: OpeningCard[], rule = rules()): CardFaceState[] {
  return cards.map((card) => (revealTier(card.variantId, rule) ? 'unseen' : 'front'));
}
