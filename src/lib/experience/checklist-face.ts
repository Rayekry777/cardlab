import type { Card } from '../domain/types';
import type { ExperienceCard } from './types';

/** The printed checklist identity is available before the photo catalogue loads. */
export function checklistFace(
  card: Pick<Card, 'id' | 'name' | 'number' | 'team' | 'rarity' | 'materialId'>,
): ExperienceCard & { team: string } {
  const material =
    card.materialId === 'prism' || card.materialId === 'refractor' ? card.materialId : 'chrome';
  return {
    id: card.id,
    name: card.name,
    number: card.number,
    team: card.team ?? '',
    subtitle: card.rarity,
    material,
  };
}
