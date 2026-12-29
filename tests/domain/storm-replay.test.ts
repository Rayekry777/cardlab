import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { cardInstanceAt } from '../../src/lib/card-instances';
import { issuedCard, privateCopies, replayCard } from '../../src/lib/experience/replay';
import type { ExperienceCard } from '../../src/lib/experience/types';
import { createHobbyOpening } from '../../src/lib/hobby';
import type { EventRecord } from '../../src/lib/issuance/engine';
import {
  commitOpening,
  flipTableCard,
  loadCardInstances,
  loadCollection,
  loadOpenings,
  openTablePack,
  prepareTablePack,
  revealedCollection,
} from '../../src/lib/storage';

const art: ExperienceCard = {
  id: 'private:foil',
  name: 'Foil',
  subtitle: 'Updated artwork',
  number: '2',
  material: 'prism',
  tier: 0,
  frontUrl: 'new.webp',
};
const event: EventRecord = {
  id: 'issued/0',
  index: 0,
  batch: 'issued',
  date: 10,
  pulls: [1, 2, 3, 4, 5, 6].map((serial) => ({ id: 'foil', tier: 3, run: 6, serial })),
  faces: ['front', 'unseen', 'unseen', 'unseen', 'back', 'unseen'],
};

describe('presentation-only close-up replays', () => {
  it('preserves frozen private tiers and print numbers across page and batch boundaries', () => {
    const events = [event, { ...event, id: 'other/0', batch: 'other' }];
    const before = structuredClone(events);
    const copies = privateCopies(events);
    expect(copies.map((c) => c.slotIndex)).toEqual([0, 4, 0, 4]);
    expect(new Set(copies.map((c) => c.key)).size).toBe(4);
    const print = issuedCard(art, copies[1]);
    expect(replayCard(print, undefined, 'private')).toMatchObject({
      frontUrl: 'new.webp',
      tier: 3,
      stamp: '5/6',
    });
    expect(replayCard(print)).toBeUndefined();
    expect(events).toEqual(before);
    expect(art.tier).toBe(0);
    expect(() => issuedCard(art, { id: 'other', tier: 3 })).toThrow(/不匹配/);
  });

  it('allows a transient trial slot without creating a collection instance', () => {
    const print = issuedCard(art, { id: 'foil', tier: 1 });
    expect(replayCard(print, undefined, 'trial')).toEqual(print);
    expect(print.instance).toBeUndefined();
    expect(print.stamp).toBeUndefined();
    expect(replayCard(art, undefined, 'trial')).toBeUndefined();
  });

  it('replays only the revealed copy of a numbered NBA edition, without flipping or crediting it', async () => {
    const previous = createHobbyOpening({ id: 'earlier', seed: 'audit-951' });
    const current = createHobbyOpening({ id: 'current', seed: 'audit-951' });
    const { productId, id } = current;
    const card = { ...art, id: current.cards[1].id, owned: 1 };
    const copies = () => loadCardInstances(productId, card.id, 'real', true);
    await commitOpening(previous);
    await prepareTablePack(productId, () => current);
    const faces = await openTablePack(productId, id);
    const opened = await loadOpenings();
    const ledger = await loadCollection();
    expect((await revealedCollection()).find((c) => c.card.id === card.id)?.count).toBe(1);
    const first = cardInstanceAt(previous, 1);
    expect(await copies()).toEqual([first]);
    expect(first.serial).toBeDefined();
    expect(replayCard(card, first)).toMatchObject({ instance: first, tier: 2 });
    expect(await loadCollection()).toEqual(ledger);
    expect(await loadOpenings()).toEqual(opened);
    expect(
      (
        await prepareTablePack(productId, () => {
          throw Error('redraw');
        })
      ).cardFaces,
    ).toEqual(faces);
    await flipTableCard(productId, id, 1);
    const both = await copies();
    expect(both).toHaveLength(2);
    for (const copy of both) expect(replayCard(card, copy)?.instance).toEqual(copy);
  });

  it('rejects unowned, mismatched, demo and direct-display records', () => {
    const opening = createHobbyOpening({ seed: 'audit-951' });
    const copy = cardInstanceAt(opening, 1);
    const card = { ...art, id: copy.cardId, owned: 1 };
    expect(replayCard(card)).toBeUndefined();
    expect(replayCard({ ...card, owned: 0 }, copy)).toBeUndefined();
    expect(replayCard(card, { ...copy, cardId: 'wrong' })).toBeUndefined();
    expect(replayCard(card, { ...copy, mode: 'demo' })).toBeUndefined();
    expect(replayCard({ ...card, instance: copy, tier: 0 })).toBeUndefined();
    expect(replayCard({ ...card, instance: copy, tier: 4 })?.tier).toBe(4);
    expect(
      replayCard(card, copy, undefined, {
        threshold: 20,
        override: { [card.id.split(':')[0]]: 0 },
      }),
    ).toBeUndefined();
  });
});
