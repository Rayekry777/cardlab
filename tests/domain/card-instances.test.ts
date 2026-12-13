import { describe, expect, it } from 'vitest';
import { cardInstanceAt } from '../../src/lib/card-instances';
import { createHobbyOpening } from '../../src/lib/hobby';
import release from '../../src/lib/hobby/data/v1.json';
import { hobbyPrintRun } from '../../src/lib/hobby/print-runs';
import { openingFaces } from '../../src/lib/nba-catalog';

const opening = createHobbyOpening({
  id: 'old-archive-pack',
  seed: 'audit-951',
  createdAt: '2026-11-18T00:00:00.000Z',
});

describe('collection identities and verified print runs', () => {
  it('projects one stable copy per slot without modifying the original draw or snapshot', () => {
    const snapshot = JSON.stringify(opening);
    const faces = openingFaces(opening);
    const copies = faces.map((face) => face.instance!);
    expect(opening.cards.map((card) => card.variantId)).toEqual([
      'base-refractor-negative',
      'base-refractor-gold',
      'base',
      'base',
    ]);
    expect(new Set(copies.map((copy) => copy.collectionNumber)).size).toBe(4);
    expect(copies[1]).toMatchObject({
      collectionNumber: 'CL-old-archive-pack-02',
      openingId: opening.id,
      slotIndex: 1,
      cardId: opening.cards[1].id,
      serial: {
        printRun: 50,
        label: expect.stringMatching(/^\d\d\/50$/),
        sourceUrl: expect.stringMatching(/^https:\/\//),
      },
    });
    expect(copies.filter((copy) => copy.serial)).toHaveLength(1);
    expect(JSON.stringify(opening)).toBe(snapshot);
    const replay = createHobbyOpening({ ...opening, id: 'independent-pack' });
    const samePull = cardInstanceAt(replay, 1);
    expect(samePull.serial).toEqual(copies[1].serial);
    expect(samePull.id).not.toBe(copies[1].id);
    expect(cardInstanceAt(JSON.parse(snapshot), 1)).toEqual(copies[1]);
    expect(() => cardInstanceAt(opening, 4)).toThrow(/卡位/);
  });

  it('limits rules to exact documented editions, including the subzero and Logoman formats', () => {
    const enabled = release.events.filter((event) => hobbyPrintRun(event.id));
    expect(enabled.length).toBeGreaterThan(140);
    for (const { id } of enabled) {
      const rule = hobbyPrintRun(id)!;
      expect(rule.count).toBeGreaterThan(0);
      expect(rule.sourceUrl).toMatch(/^https:\/\//);
    }
    expect(hobbyPrintRun('base-refractor-gold-wave')?.count).toBe(50);
    expect(hobbyPrintRun('gold-logoman')?.count).toBe(4);
    expect(hobbyPrintRun('gold-logoman-ii')?.count).toBe(1);
    expect(hobbyPrintRun('base-card-image-variation-refractor-gold-speckle')?.count).toBe(50);
    expect(hobbyPrintRun('base-refractor-gold-speckle')).toBeUndefined();
    const copyWithVariant = (variantId: string) => {
      const cards = [{ ...opening.cards[0], id: variantId + ':25', variantId }];
      return cardInstanceAt({ ...opening, cards }, 0);
    };
    expect(copyWithVariant('base-frozenfractor').serial).toMatchObject({
      value: expect.any(Number),
      printRun: 5,
      label: expect.stringMatching(/^−[1-5]\/0$/),
    });
    expect(copyWithVariant('gold-logoman-ii').serial?.label).toBe('1/1');
    expect(copyWithVariant('base').serial).toBeUndefined();
    expect(cardInstanceAt({ ...opening, mode: 'demo' }, 1).serial).toBeUndefined();
    expect(cardInstanceAt({ ...opening, productId: 'different-hobby' }, 1).serial).toBeUndefined();
    expect(
      cardInstanceAt({ ...opening, datasetVersion: 'other-version' }, 1).serial,
    ).toBeUndefined();
  });
});
