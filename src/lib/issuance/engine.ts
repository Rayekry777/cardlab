import { createSeededRandom } from '../domain/random';
import type { Design } from '../studio/project';
import type { CardFaceState } from '../domain';
export interface Rules {
  name: string;
  finite: boolean;
  boxes: number;
  cases: number;
  perBox: number;
  slots: { group: string; count: number }[];
  unique: boolean;
  guarantee: string;
  window: number;
  cover?: string;
  color: string;
  show: 'classic' | 'flare' | 'quiet';
}
export const defaultRules = (): Rules => ({
  name: 'FIRST EDITION',
  finite: false,
  boxes: 1,
  cases: 1,
  perBox: 10,
  slots: [{ group: '', count: 4 }],
  unique: false,
  guarantee: '',
  window: 0,
  color: '#234f96',
  show: 'classic',
});
export interface Draft {
  rules: Rules;
  included: string[];
}
export interface Pull {
  id: string;
  serial?: number;
  run?: number;
  tier: number;
}
export interface Batch {
  id: string;
  rules: Rules;
  pool: Pick<Design, 'group' | 'weight' | 'id' | 'supply' | 'tier'>[];
  schedule: Pull[][];
  opened: number;
  misses: number;
  created: number;
}
export interface EventRecord {
  id: string;
  batch: string;
  index: number;
  pulls: Pull[];
  faces: CardFaceState[];
  date: number;
}
type Item = Batch['pool'][number];
export const total = (r: Rules) => r.cases * r.boxes * r.perBox;
const matches = (card: Item, group: string) => !group || group === card.group;
const integer = (n: number, min: number, max: number) =>
  Number.isInteger(n) && n >= min && n <= max;
export function validate(r: Rules, pool: Item[]) {
  if (
    !['classic', 'quiet', 'flare'].includes(r.show) ||
    typeof r.finite !== 'boolean' ||
    typeof r.unique !== 'boolean' ||
    !Array.isArray(r.slots) ||
    r.slots.length > 12 ||
    r.slots.some((x) => typeof x.group !== 'string')
  )
    throw Error('发行参数无效');
  if (!r.name.trim() || r.name.length > 32 || !pool.length) throw Error('请设置卡包名称并选择卡片');
  if (new Set(pool.map((x) => x.id)).size !== pool.length) throw Error('卡池身份重复');
  if (
    pool.some(
      (c) =>
        !c.group.trim() ||
        !integer(c.tier, 0, 4) ||
        !Number.isFinite(c.weight) ||
        c.weight <= 0 ||
        c.weight > 1e6 ||
        !integer(c.supply, 0, 99999),
    )
  )
    throw Error('检查卡组、权重和限量编号');
  const size = r.slots.reduce((a, x) => a + x.count, 0);
  if (!integer(size, 1, 12) || r.slots.some((x) => !integer(x.count, 1, 12)))
    throw Error('每包支持 1–12 张，各卡位至少一张');
  if (
    r.finite &&
    (![r.boxes, r.cases, r.perBox].every((n) => integer(n, 1, 2000)) || total(r) > 2000)
  )
    throw Error('请将每个批次设为 1–2000 包');
  const n = r.finite ? total(r) : 1;
  if (!integer(r.window, 0, 10000)) throw Error('保底间隔应为 0–10000 的整数');
  for (const group of new Set(r.slots.map((s) => s.group))) {
    const items = pool.filter((c) => matches(c, group));
    const count = r.slots
      .filter((s) => !group || s.group === group)
      .reduce((v, s) => v + s.count, 0);
    if (!items.length) throw Error((group || '全部') + ' 卡位没有候选卡');
    if (r.unique && items.length < count)
      throw Error((group || '本包') + ' 还缺 ' + (count - items.length) + ' 款不同的卡片');
    if (r.finite && items.reduce((a, c) => a + (c.supply || Infinity), 0) < n * count)
      throw Error((group || '本批') + ' 库存不足，请减少包数或增加卡片');
  }
  if (r.window) {
    const hits = pool.filter((c) => c.group === r.guarantee);
    if (!r.guarantee || !hits.length || !r.slots.some((s) => matches(hits[0], s.group)))
      throw Error('保底组必须有可用卡位');
    if (r.finite && hits.reduce((a, c) => a + (c.supply || Infinity), 0) < Math.floor(n / r.window))
      throw Error('限量库存不足以兑现保底');
  }
}
function pickPack(
  batch: Batch,
  index: number,
  remaining: Map<string, number>,
  misses: number,
  random: () => number,
) {
  const { rules: r, pool } = batch;
  const keys = r.slots.flatMap((s) => Array<string>(s.count).fill(s.group));
  const need = r.window > 0 && misses + 1 >= r.window;
  if (need && !keys.includes(r.guarantee)) keys[keys.lastIndexOf('')] = r.guarantee;
  // Fill constrained slots first. Reinsert them in their original presentation order.
  const order = keys.map((_, i) => i).sort((a, b) => Number(!keys[a]) - Number(!keys[b]));
  const chosen: Item[] = [];
  const used = new Set<string>();
  const left = total(r) - index - 1;
  const stocks = new Map<string, number>();
  const quota = new Map<string, number>();
  // Each edition can fill at most one slot in each remaining pack.
  const capacity = new Map<string, number>();
  let future = 0;
  if (r.finite && r.unique) {
    for (const item of pool) {
      const n = Math.min(left, remaining.get(item.id) ?? Infinity);
      capacity.set(item.group, (capacity.get(item.group) ?? 0) + n);
      future += n;
    }
  }
  if (r.finite) {
    for (const c of pool)
      stocks.set(c.group, (stocks.get(c.group) ?? 0) + (remaining.get(c.id) ?? Infinity));
    for (const s of r.slots) quota.set(s.group, (quota.get(s.group) ?? 0) + s.count);
  }
  for (const i of order) {
    const candidates = pool.filter((c) => {
      if (!matches(c, keys[i]) || (r.unique && used.has(c.id))) return false;
      if (!r.finite) return true;
      const available = remaining.get(c.id) ?? Infinity;
      if (!available) return false;
      if (r.unique && available <= left) {
        if (future - 1 < left * keys.length) return false;
        const reserved = r.window && r.guarantee === c.group ? Math.floor(left / r.window) : 0;
        if (capacity.get(c.group)! - 1 < Math.max(reserved, (quota.get(c.group) ?? 0) * left))
          return false;
      }
      if (!keys[i] && available !== Infinity) {
        const count = stocks.get(c.group)!;
        const required = (quota.get(c.group) ?? 0) * left;
        const reserved = r.window && r.guarantee === c.group ? Math.floor(left / r.window) : 0;
        if (count <= Math.max(required, reserved)) return false;
      }
      return true;
    });
    if (!candidates.length)
      throw Error('第 ' + (index + 1) + ' 包无法填满第 ' + (i + 1) + ' 位，请检查库存、保底与去重');
    let draw = random() * candidates.reduce((a, c) => a + c.weight, 0);
    const card = candidates.find((c) => (draw -= c.weight) < 0) ?? candidates.at(-1)!;
    chosen[i] = card;
    used.add(card.id);
    if (r.finite && card.supply) {
      if (r.unique && remaining.get(card.id)! <= left) {
        future--;
        capacity.set(card.group, capacity.get(card.group)! - 1);
      }
      remaining.set(card.id, remaining.get(card.id)! - 1);
      stocks.set(card.group, stocks.get(card.group)! - 1);
    }
  }
  return {
    pulls: chosen.map((c) => ({
      id: c.id,
      tier: c.tier,
      run: c.supply || undefined,
      serial: c.supply ? 1 + Math.floor(random() * c.supply) : undefined,
    })),
    misses: !r.window || chosen.some((c) => c.group === r.guarantee) ? 0 : misses + 1,
  };
}
export function issue(r: Rules, cards: Item[], id: string = crypto.randomUUID()): Batch {
  const pool = cards.map(({ id, group, weight, supply, tier }) => ({
    id,
    group,
    weight,
    supply,
    tier,
  }));
  validate(r, pool);
  const batch: Batch = {
    id,
    rules: structuredClone(r),
    pool,
    opened: 0,
    misses: 0,
    schedule: [],
    created: Date.now(),
  };
  if (!r.finite) return batch;
  let lastError;
  for (let attempt = 0; attempt < 24; attempt++) {
    const random = createSeededRandom(id + '/' + attempt);
    const remaining = new Map(pool.filter((c) => c.supply).map((c) => [c.id, c.supply]));
    batch.schedule = [];
    let misses = 0;
    try {
      // Lazy Fisher-Yates avoids allocating the entire print run per card.
      const serials = new Map<string, Map<number, number>>();
      const cursor = new Map<string, number>();
      for (let i = 0; i < total(r); i++) {
        const result = pickPack(batch, i, remaining, misses, random);
        misses = result.misses;
        for (const draw of result.pulls) {
          if (!draw.run) continue;
          const swaps = serials.get(draw.id) ?? new Map<number, number>();
          serials.set(draw.id, swaps);
          const n = cursor.get(draw.id) ?? draw.run;
          const pos = Math.floor(random() * n);
          draw.serial = swaps.get(pos) ?? pos + 1;
          swaps.set(pos, swaps.get(n - 1) ?? n);
          cursor.set(draw.id, n - 1);
        }
        batch.schedule.push(result.pulls);
      }
      return batch;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}
export function nextPack(b: Batch) {
  if (b.rules.finite && b.opened >= b.schedule.length) throw Error('本批已售罄，请重新发行');
  const result = b.rules.finite
    ? { pulls: b.schedule[b.opened], misses: 0 }
    : pickPack(b, b.opened, new Map(), b.misses, createSeededRandom(b.id + '/' + b.opened));
  const record: EventRecord = {
    id: b.id + '/' + b.opened,
    index: b.opened,
    batch: b.id,
    pulls: result.pulls,
    faces: result.pulls.map((p) => (p.tier ? 'unseen' : 'front')),
    date: Date.now(),
  };
  return { record, batch: { ...b, misses: result.misses, opened: b.opened + 1 } };
}
export function simulate(r: Rules, cards: Item[]) {
  let b = issue(r, cards, 'proof');
  const n = r.finite ? total(r) : 1000;
  const counts = new Map<string, number>();
  let hits = 0;
  for (let i = 0; i < n; i++) {
    const next = nextPack(b);
    b = next.batch;
    if (next.record.pulls.some((x) => x.tier > 0)) hits++;
    for (const draw of next.record.pulls) {
      const group = b.pool.find((c) => c.id === draw.id)!.group;
      counts.set(group, (counts.get(group) ?? 0) + 1);
    }
  }
  return (
    n +
    ' 包 · 手动揭晓 ' +
    ((hits / n) * 100).toFixed(1) +
    '% · ' +
    Array.from(counts, ([g, count]) => g + ' ' + count + ' 张').join(' / ')
  );
}
