import release from './data/v1.json';
import { createSeededRandom } from '../domain/random';
import type {
  Card,
  GenerateOpeningOptions,
  Material,
  Opening,
  OpeningCard,
  Product,
  ProductDataset,
} from '../domain/types';

export const hobbyOddsUrl =
  'https://cdn.shopify.com/s/files/1/0739/2015/1805/files/2025-26_Topps_Chrome_Basketball_Odds.pdf?v=1787931110';
export const hobbyChecklistUrl =
  'https://cdn.shopify.com/s/files/1/0662/9749/5709/files/2025-26_Topps_Chrome_Basketball_Checklist.pdf?v=1763392799';
export const hobbyModelNote =
  '每包 4 张。特殊卡种按 Topps 普通 Hobby 栏公布的每包比率出现。该表同时列出基础卡 3:1，所有行合计约为每包 4.406 张。模拟保留特殊卡种比率，余位由基础卡补足，平均每包约 2.594 张基础卡。包内搭配和同组内等概率选卡属于模拟假设。Hidden Gems 与 451 Superfractors 缺少对应卡号，命中时仅显示卡种。';
export const hobbyProduct: Product = {
  id: 'topps-chrome-basketball-2025-26-hobby',
  name: '2025–26 Topps Chrome Basketball Hobby',
  category: 'basketball',
  brand: 'Topps',
  series: 'Topps Chrome Basketball',
  language: 'en',
  market: 'US',
  packaging: 'FGC006465-DB',
  season: '2025–26',
  packSize: 4,
  packsPerBox: 20,
  cardsPerBox: 80,
  baseSetCount: 299,
};
// Both hashes and the parsing contract are pinned in scripts/extract-hobby-release.py.
// Keep this release and model available when adding a subsequent revision.
export const hobbyDatasetVersion = 'chrome-2025-26-hobby.d63c903f.152e0e3e.v1';
const modelVersion = 'hobby-pack-marginals-v1';
export const hobbyMaterials: Material[] = [
  { id: 'chrome', name: 'Chrome', effect: 'foil' },
  { id: 'refractor', name: 'Refractor', effect: 'holo' },
  { id: 'prism', name: 'Prism', effect: 'prism' },
];
type ChecklistRow = [number: string, name: string, team: string | null, rookie: boolean];
type OddsRow = (typeof release.events)[number];
const groups = new Map<string, ChecklistRow[]>(
  Object.entries(release.groups).map(([group, cards]) => [
    group,
    Object.entries(cards).map(([number, row]) => [
      number,
      row[0] as string,
      row[1] as string | null,
      row[2] as boolean,
    ]),
  ]),
);
const base = release.events[0];
export const baseParallelIds: ReadonlySet<string> = new Set(
  release.events
    .filter((event) => event.group === 'base-cards' && event.id !== base.id)
    .map((event) => event.id),
);
const baseRows = groups.get('base-cards')!;
const specialEvents = release.events.slice(1).map((event) => {
  const [hits, packs] = event.ratio.split(':').map(Number);
  return { event, rate: hits / packs };
});
const expectedSpecialCount = specialEvents.reduce((sum, entry) => sum + entry.rate, 0);
const baseRatePerPlace = (hobbyProduct.packSize - expectedSpecialCount) / hobbyProduct.packSize;
const packIntervals = [
  ...specialEvents,
  ...Array.from({ length: hobbyProduct.packSize }, () => ({ event: base, rate: baseRatePerPlace })),
];

function materialFor(event: OddsRow): Material {
  if (event.id.includes('prism') || event.id.includes('superfractor')) return hobbyMaterials[2];
  if (event.id.includes('fractor') || event.id.includes('speckle')) return hobbyMaterials[1];
  return hobbyMaterials[0];
}

function cardFor(event: OddsRow, row?: ChecklistRow): Card {
  const number = row?.[0] ?? '—';
  const id = event.id + ':' + (row?.[0] ?? 'unlisted');
  return {
    id,
    number,
    variantId: event.id,
    artworkKey: id,
    name: row?.[1] ?? event.label,
    rarity: event.label.replace(/Refrators|Refactors/g, 'Refractors'),
    materialId: materialFor(event).id,
    ...(row?.[2] && { team: row[2] }),
    ...(row
      ? { rookie: row[3] }
      : { identityUnlisted: true, description: '官方清单未列出本卡种的单卡编号。' }),
  };
}

/** Stable ordinary-base identities; ownership and available photographs are independent. */
export const hobbyBaseCards: Card[] = baseRows.map((row) => cardFor(base, row));

function shuffle<T>(items: T[], random: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const other = Math.floor(random() * (i + 1));
    [items[i], items[other]] = [items[other], items[i]];
  }
  return items;
}

/** Systematic sampling with randomized interval order preserves each event marginal.
 * A unit-spaced random lattice intersects an interval of length p ≤ 1 with probability p.
 * Four base intervals fill the unused capacity. Sampling them alongside the specials
 * allows all-base packs and multiple hits without adding a guaranteed special slot.
 */
function drawEvents(random: () => number): OddsRow[] {
  let point = random();
  let end = 0;
  const selected: OddsRow[] = [];
  for (const { event, rate } of shuffle([...packIntervals], random)) {
    end += rate;
    if (point < end && selected.length < hobbyProduct.packSize) {
      selected.push(event);
      point += 1;
    }
  }
  if (selected.length !== hobbyProduct.packSize) throw new Error('Hobby 概率模型的总容量无效。');
  return shuffle(selected, random);
}

function snapshot(cards: OpeningCard[]): ProductDataset {
  return {
    schemaVersion: 1,
    mode: 'real',
    version: hobbyDatasetVersion,
    product: { ...hobbyProduct },
    cards: cards.map(({ slotId: _slotId, material: _material, ...card }) => card),
    materials: structuredClone(hobbyMaterials),
    imageAssets: [],
    rules: { kind: 'builtin-hobby-reference', independentPacks: true, modelVersion, slots: [] },
    evidence: [
      {
        id: 'topps-hobby-odds',
        type: 'official',
        publisher: 'Topps',
        title: 'Hobby pack odds',
        url: hobbyOddsUrl,
      },
      {
        id: 'topps-checklist',
        type: 'official',
        publisher: 'Topps',
        title: '2025–26 Chrome Basketball checklist',
        url: hobbyChecklistUrl,
      },
    ],
    coverage: {
      cardsComplete: false,
      materialsComplete: false,
      packRulesComplete: false,
      probabilitiesComplete: false,
      rightsCleared: false,
    },
  };
}

export function createHobbyOpening(options: GenerateOpeningOptions = {}): Opening {
  if (options.mode !== undefined && options.mode !== 'real')
    throw new Error('Hobby 开包模式无效。');
  const id = options.id ?? crypto.randomUUID();
  const seed = options.seed ?? crypto.randomUUID();
  const date = options.createdAt === undefined ? new Date() : new Date(options.createdAt);
  if (!id.trim() || !seed.trim() || !Number.isFinite(date.getTime()))
    throw new Error('Hobby 开包标识、种子或时间无效。');
  const random = createSeededRandom(
    JSON.stringify([hobbyProduct.id, hobbyDatasetVersion, modelVersion, seed]),
  );
  const availableBase = [...baseRows];
  const cards = drawEvents(random).map((event): OpeningCard => {
    let row: ChecklistRow | undefined;
    if (event === base) {
      // Draw ordinary base without duplicates in the same pack.
      row = availableBase.splice(Math.floor(random() * availableBase.length), 1)[0];
    } else if (event.group) {
      const candidates = groups.get(event.group)!;
      row = candidates[Math.floor(random() * candidates.length)];
    }
    return { ...cardFor(event, row), material: { ...materialFor(event) }, slotId: event.id };
  });
  return {
    id,
    seed,
    cards,
    createdAt: date.toISOString(),
    productId: hobbyProduct.id,
    datasetVersion: hobbyDatasetVersion,
    modelVersion,
    mode: 'real',
    datasetSnapshot: snapshot(cards),
  };
}

/** Compare only a tiny four-result snapshot, irrespective of JSON object key ordering. */
function sameSnapshot(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const fields = Object.entries(right);
  return (
    fields.length === Object.keys(left).length &&
    fields.every(
      ([key, value]) =>
        Object.hasOwn(left, key) && sameSnapshot((left as Record<string, unknown>)[key], value),
    )
  );
}

export function replayHobbyOpening(
  reference: ProductDataset,
  options: GenerateOpeningOptions,
): Opening {
  if (reference.version !== hobbyDatasetVersion || reference.rules.modelVersion !== modelVersion)
    throw new Error('找不到此 Hobby 存档对应的数据或概率模型版本。');
  const opening = createHobbyOpening(options);
  if (!sameSnapshot(reference, opening.datasetSnapshot))
    throw new Error('Hobby 快照与冻结版本的开包结果不一致。');
  return opening;
}
