import type { CollectionCard } from '../experience/types';

export type CollectionView = 'all' | 'base' | 'special' | 'owned' | 'images';

function searchable(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Preserve the official checklist order provided by the catalog. */
export function collectionResults(cards: CollectionCard[], view: CollectionView, query: string) {
  const words = searchable(query).trim().split(/\s+/).filter(Boolean);
  const records: CollectionCard[] = [];
  for (const card of cards) {
    if (
      (view === 'owned' && !card.owned) ||
      (view === 'images' &&
        (!card.frontUrl || card.derivedVisual) &&
        (!card.backUrl || card.backSimulated)) ||
      ((view === 'base' || view === 'special') && card.group !== view)
    )
      continue;
    if (words.length) {
      const text = searchable([card.name, card.team, '#' + card.number, card.subtitle].join(' '));
      if (
        !words.every((word) =>
          word.startsWith('#') ? searchable(card.number) === word.slice(1) : text.includes(word),
        )
      )
        continue;
    }
    records.push(card);
  }
  return records;
}
