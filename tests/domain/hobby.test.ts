import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { generateOpening } from '../../src/lib/domain';
import { createHobbyOpening, hobbyBaseCards, hobbyProduct } from '../../src/lib/hobby';
import release from '../../src/lib/hobby/data/v1.json';

const frozen = {
  seed: 'cardlab',
  id: 'known-pack',
  mode: 'real' as const,
  createdAt: '2026-11-19T00:00:00.000Z',
};

describe('2025–26 Topps Chrome Basketball Hobby', () => {
  it('pins the complete printed base numbering, the exact input revision and the Hobby column', () => {
    expect(hobbyProduct.packaging).toBe('FGC006465-DB');
    expect(hobbyBaseCards.map((row) => +row.number)).toEqual(
      Array.from({ length: 300 }, (_, i) => i + 1).filter((n) => n !== 226),
    );
    expect(hobbyBaseCards.find((row) => row.id === 'base:151')).toMatchObject({
      name: 'Anthony Edwards',
      team: 'Minnesota Timberwolves',
      variantId: 'base',
    });
    expect(createHash('sha256').update(JSON.stringify(release)).digest('hex')).toBe(
      '0b5cf367af4b048468519e3413c5d7050f1c6aa26661fc2b6224fdc101f7f12d',
    );
    const odds = new Map(release.events.map((row) => [row.id, row.ratio]));
    expect(odds.size).toBe(208);
    expect(odds.get('base')).toBe('3:1');
    expect(odds.get('base-refractor')).toBe('1:3');
    expect(odds.get('base-refractor-prism')).toBe('1:5');
    expect(odds.get('base-superfractor')).toBe('1:21767');
    expect(odds.has('base-refractor-geometric-gold')).toBe(false);
    expect(odds.has('go-time')).toBe(false);
  });

  it('freezes four printed identities in opening order without persisting the whole catalogue', () => {
    const result = createHobbyOpening(frozen);
    expect(result.cards.map((card) => card.id)).toEqual([
      'base:103',
      'base:36',
      'base:74',
      'base:293',
    ]);
    expect(result.cards.every((card) => card.number && card.name && card.material)).toBe(true);
    expect(result.datasetSnapshot.cards).toHaveLength(4);
    expect(JSON.stringify(result).length).toBeLessThan(8000);
    expect(generateOpening(result.datasetSnapshot, frozen)).toEqual(result);
    const corrupt = structuredClone(result.datasetSnapshot);
    corrupt.cards[0].name = 'x';
    expect(() => generateOpening(corrupt, frozen)).toThrow('快照');
    corrupt.version = 'unknown';
    expect(() => generateOpening(corrupt, frozen)).toThrow('版本');
  });

  it.each([
    ['11582', 'hidden-gems', 'Hidden Gems'],
    ['259341', '451-superfractor', '451 Superfractors'],
  ])('keeps unpublished checklist outcomes in the draw (%s)', (seed, variantId, name) => {
    const hit = createHobbyOpening({ ...frozen, seed }).cards.find(
      (card) => card.variantId === variantId,
    );
    expect(hit).toMatchObject({ identityUnlisted: true, number: '—', name });
  });

  it('preserves the common pack-level marginals within sampling error and the four-card capacity', () => {
    const counts = new Map<string, number>();
    const specialCounts = new Set<number>();
    const n = 12000;
    for (let i = 0; i < n; i++) {
      const { cards } = createHobbyOpening({ ...frozen, seed: String(i) });
      if (cards.length !== 4 || new Set(cards.map((card) => card.id)).size !== 4)
        throw new Error('Invalid pack capacity or duplicate');
      for (const card of cards) counts.set(card.variantId, (counts.get(card.variantId) ?? 0) + 1);
      specialCounts.add(cards.filter((card) => card.variantId !== 'base').length);
    }
    expect(Array.from(specialCounts).sort()).toEqual([0, 1, 2, 3, 4]);
    for (const [id, probability] of [
      ['base-refractor', 1 / 3],
      ['base-refractor-prism', 1 / 5],
      ['base-refractor-negative', 1 / 31],
      ['clutch-gene', 1 / 11],
    ] as const) {
      expect(Math.abs((counts.get(id) ?? 0) / n - probability)).toBeLessThan(
        5 * Math.sqrt((probability * (1 - probability)) / n),
      );
    }
    const specialCount = release.events
      .slice(1)
      .reduce((sum, row) => sum + 1 / Number(row.ratio.split(':')[1]), 0);
    expect(specialCount).toBeCloseTo(1.406445811019129, 12);
    expect(Math.abs((counts.get('base') ?? 0) / n - (4 - specialCount))).toBeLessThan(0.022);
  });
});
