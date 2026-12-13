import type { GenerateOpeningOptions, Opening, ProductDataset } from './types';
import { getReleaseReadiness, validateDataset } from './validation';
import { createSeededRandom } from './random';
import { replayHobbyOpening } from '../hobby';
export { createSeededRandom } from './random';

function randomId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  throw new Error('当前环境不支持安全随机数，请提供 seed 和 id。');
}

/** Draw every result before animation begins; gestures never alter the outcome. */
export function generateOpening(
  dataset: ProductDataset,
  options: GenerateOpeningOptions = {},
): Opening {
  // Only a known immutable local model can interpret its compact replay reference.
  if (dataset?.rules?.kind === 'builtin-hobby-reference')
    return replayHobbyOpening(dataset, options);
  const validation = validateDataset(dataset);
  if (!validation.valid) throw new Error(`数据集无效：${validation.errors.join(' ')}`);
  const mode = options.mode ?? 'demo';
  if (mode !== 'demo' && mode !== 'real') throw new Error('开包模式无效。');
  if (mode === 'real') {
    const readiness = getReleaseReadiness(dataset);
    if (!readiness.ready) throw new Error(`真实模式尚未开放：${readiness.reasons.join(' ')}`);
  } else if (
    dataset.mode !== 'demo' ||
    dataset.rules.slots.some(
      (slot) =>
        slot.basis !== 'assumed' ||
        !slot.evidenceIds.some((id) =>
          dataset.evidence.some(
            (item) => item.id === id && item.type === 'assumption' && item.excerpt?.trim(),
          ),
        ),
    )
  ) {
    throw new Error('演示模式必须使用 demo 数据集及附有说明的 assumed 规则。');
  }
  const seed = options.seed ?? randomId();
  const id = options.id ?? randomId();
  if (!seed.trim() || !id.trim()) throw new Error('seed 和 id 不能为空。');
  const date = options.createdAt === undefined ? new Date() : new Date(options.createdAt);
  if (!Number.isFinite(date.getTime())) throw new Error('开包时间无效。');
  const createdAt = date.toISOString();
  // Scope the stream to an exact product/package and frozen data/model version.
  const random = createSeededRandom(
    JSON.stringify([
      dataset.product.id,
      dataset.product.packaging,
      dataset.version,
      dataset.rules.modelVersion,
      seed,
    ]),
  );
  const cards = new Map(dataset.cards.map((card) => [card.id, card]));
  const materials = new Map(dataset.materials.map((material) => [material.id, material]));
  const results: Opening['cards'] = [];
  for (const slot of dataset.rules.slots) {
    const total = slot.entries.reduce((sum, entry) => sum + entry.weight, 0);
    for (let index = 0; index < slot.count; index++) {
      let threshold = random() * total;
      let selected = slot.entries[slot.entries.length - 1];
      for (const entry of slot.entries) {
        threshold -= entry.weight;
        if (threshold < 0) {
          selected = entry;
          break;
        }
      }
      const card = cards.get(selected.cardId)!;
      results.push(
        structuredClone({ ...card, material: materials.get(card.materialId)!, slotId: slot.id }),
      );
    }
  }
  return {
    id,
    productId: dataset.product.id,
    datasetVersion: dataset.version,
    modelVersion: dataset.rules.modelVersion,
    seed,
    createdAt,
    cards: results,
    mode,
    datasetSnapshot: structuredClone(dataset),
  };
}
