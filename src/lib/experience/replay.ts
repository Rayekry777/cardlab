import type { CardInstance } from '../card-instances';
import { hobbyProduct } from '../hobby';
import type { EventRecord, Pull } from '../issuance/engine';
import { levels, revealTier, rules, type Rules } from './reveal';
import type { ExperienceCard } from './types';

/** Only a revealed private slot or an active trial may opt into private replays. */
export type PrivateReplay = 'private' | 'trial';

/** Keep the absolute slot even when the shelf groups duplicates by design. */
export function privateCopies(events: readonly EventRecord[]) {
  return events.flatMap((event) =>
    event.pulls.flatMap((pull, slotIndex) => {
      const face = event.faces[slotIndex];
      if (face !== 'front' && face !== 'back') return [];
      return [
        {
          ...pull,
          key: JSON.stringify([event.id, slotIndex]),
          batch: event.batch,
          packIndex: event.index,
          slotIndex,
        },
      ];
    }),
  );
}

/** Artwork can change after issue. Its tier and simulated print number cannot. */
export function issuedCard(art: ExperienceCard, pull: Pull): ExperienceCard {
  if (art.id !== 'private:' + pull.id) throw Error('卡面与发行记录不匹配');
  return {
    ...art,
    tier: pull.tier,
    stamp: pull.run && pull.serial ? pull.serial + '/' + pull.run : undefined,
  };
}

/** Read-only presentation. A checklist entry or a design alone is never a copy.
 * The room supplies selected copies from loadCardInstances(..., true) only.
 */
export function replayCard(
  card: ExperienceCard & { owned?: number },
  selected?: CardInstance,
  privateReplay?: PrivateReplay,
  policy?: Rules,
): ExperienceCard | undefined {
  const eligible = (tier: number) => Number.isInteger(tier) && tier > 0 && tier < levels.length;
  if (card.id.startsWith('private:')) {
    return privateReplay && eligible(card.tier ?? 0) ? { ...card } : undefined;
  }
  const copy = card.instance ?? selected;
  if (
    !copy ||
    copy.mode !== 'real' ||
    copy.productId !== hobbyProduct.id ||
    copy.cardId !== card.id ||
    (!card.instance && !(card.owned && card.owned > 0))
  )
    return;
  // NBA archives record the physical copy, not a historical show configuration.
  const tier =
    card.instance?.id === copy.id && card.tier !== undefined
      ? card.tier
      : revealTier(card.id.split(':')[0], policy ?? rules());
  return eligible(tier) ? { ...card, instance: copy, tier } : undefined;
}
