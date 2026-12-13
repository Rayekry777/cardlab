import { createSeededRandom } from './domain/random';
import type { Opening, OpeningMode } from './domain/types';
import { hobbyDatasetVersion, hobbyProduct } from './hobby';
import { hobbyPrintRun } from './hobby/print-runs';

export interface SimulatedSerial {
  value: number;
  printRun: number;
  label: string;
  sourceUrl: string;
}

export interface CardInstance {
  id: string;
  collectionNumber: string;
  openingId: string;
  slotIndex: number;
  openedAt: string;
  mode: OpeningMode;
  productId: string;
  cardId: string;
  serial?: SimulatedSerial;
}

/**
 * An edition may appear twice in one pack. An instance is always one slot in
 * one immutable opening. No counter or insertion order is shared across tabs.
 * This projection also works on unmodified v1 archives.
 */
export function cardInstanceAt(opening: Opening, slotIndex: number): CardInstance {
  const card = opening.cards[slotIndex];
  if (!Number.isInteger(slotIndex) || !card) throw new RangeError('无效卡位。');
  const instance: CardInstance = {
    id: JSON.stringify([opening.id, slotIndex]),
    collectionNumber: `CL-${opening.id}-${String(slotIndex + 1).padStart(2, '0')}`,
    openingId: opening.id,
    slotIndex,
    openedAt: opening.createdAt,
    mode: opening.mode,
    productId: opening.productId,
    cardId: card.id,
  };
  if (
    opening.mode !== 'real' ||
    opening.productId !== hobbyProduct.id ||
    opening.datasetVersion !== hobbyDatasetVersion ||
    opening.datasetSnapshot.rules.kind !== 'builtin-hobby-reference' ||
    card.identityUnlisted
  )
    return instance;
  const rule = hobbyPrintRun(card.variantId);
  if (!rule) return instance;

  // Independent, versioned per-slot stream; the pack's draw sequence is frozen.
  // Independent simulated packs can have the same stamp (necessarily so for 1/1s).
  const random = createSeededRandom(
    JSON.stringify(['cardlab-serial-v1', opening.datasetVersion, opening.seed, slotIndex, card.id]),
  );
  const position = 1 + Math.floor(random() * rule.count);
  const label = rule.negative
    ? `−${position}/0`
    : `${String(position).padStart(String(rule.count).length, '0')}/${rule.count}`;
  instance.serial = {
    value: rule.negative ? -position : position,
    printRun: rule.count,
    label,
    sourceUrl: rule.sourceUrl,
  };
  return instance;
}
