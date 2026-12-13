import { describe, expect, it } from 'vitest';
import {
  createSeededRandom,
  generateOpening,
  getReleaseReadiness,
  validateDataset,
} from '../../src/lib/domain';
import { demoDataset, mixedDataset } from './fixtures';

describe('deterministic pack model', () => {
  it('reproduces a pack from seed without sharing mutable card/material references', () => {
    const dataset = demoDataset();
    const options = { id: 'opening', seed: 'repeatable', createdAt: '2026-11-18T00:00:00Z' };
    const first = generateOpening(dataset, options);
    expect(first).toEqual(generateOpening(structuredClone(dataset), options));
    expect(first.cards).toHaveLength(4);
    expect(first.cards.map((card) => card.slotId)).toEqual(['base', 'base', 'base', 'special']);
    first.cards[0].material.name = 'changed';
    first.datasetSnapshot.cards[0].name = 'changed';
    expect(dataset.materials[0].name).toBe('纸卡');
    expect(dataset.cards[0].name).toBe('A');
  });

  it('keeps every draw inside its own slot and product pool', () => {
    const dataset = demoDataset();
    const other = demoDataset();
    other.product.id = 'another-product';
    other.cards = [{ ...other.cards[0], id: 'only-other' }];
    other.rules.slots = [
      { ...other.rules.slots[0], count: 4, entries: [{ cardId: 'only-other', weight: 1 }] },
    ];
    const pack = generateOpening(other, { seed: 'same', id: 'other' });
    expect(pack.cards.every((card) => card.id === 'only-other')).toBe(true);
    for (let index = 0; index < 300; index++) {
      const cards = generateOpening(dataset, { seed: String(index), id: String(index) }).cards;
      expect(cards.slice(0, 3).every((card) => ['a', 'b'].includes(card.id))).toBe(true);
      expect(['b', 'c']).toContain(cards[3].id);
    }
  });

  it('samples slot weights within a meaningful tolerance', () => {
    const dataset = demoDataset();
    let rare = 0;
    const count = 6000;
    for (let index = 0; index < count; index++)
      if (
        generateOpening(dataset, { seed: `distribution-${index}`, id: String(index) }).cards[3]
          .id === 'c'
      )
        rare++;
    expect(rare / count).toBeGreaterThan(0.08);
    expect(rare / count).toBeLessThan(0.12);
  });

  it('returns random values in [0,1) with a stable sequence', () => {
    const first = createSeededRandom('seed');
    const second = createSeededRandom('seed');
    for (let index = 0; index < 100; index++) {
      const value = first();
      expect(value).toBe(second());
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

describe('source and release gates', () => {
  it('rejects bad weights, cross-product references, and mismatched pack counts', () => {
    const dataset = demoDataset();
    dataset.rules.slots[0].entries[0].weight = NaN;
    dataset.rules.slots[0].entries[1].cardId = 'card-from-a-different-product';
    dataset.rules.slots[0].count = 2;
    const result = validateDataset(dataset);
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toMatch(/权重/);
    expect(result.errors.join(' ')).toMatch(/当前商品之外/);
    expect(result.errors.join(' ')).toMatch(/卡位数量/);
    expect(() => generateOpening(dataset)).toThrow();
  });

  it('never upgrades original demo art to real by flipping coverage flags', () => {
    const dataset = demoDataset();
    dataset.coverage = {
      cardsComplete: true,
      materialsComplete: true,
      packRulesComplete: true,
      probabilitiesComplete: true,
      rightsCleared: true,
    };
    expect(getReleaseReadiness(dataset).ready).toBe(false);
    expect(() => generateOpening(dataset, { mode: 'real' })).toThrow(/真实模式尚未开放/);
    dataset.rules.slots[0].basis = 'official';
    expect(() => generateOpening(dataset)).toThrow(/演示模式必须/);
  });

  it('accepts an explicitly scoped category model and rejects unsupported event semantics', () => {
    const dataset = mixedDataset();
    expect(validateDataset(dataset)).toEqual({ valid: true, errors: [] });
    expect(getReleaseReadiness(dataset)).toEqual({ ready: true, reasons: [] });
    expect(
      generateOpening(dataset, { mode: 'real', id: 'real-fixture', seed: 'fixture' }).mode,
    ).toBe('real');
    dataset.evidence.find((item) => item.id === 'category')!.event = 'pack-structure';
    expect(getReleaseReadiness(dataset).ready).toBe(false);
  });

  it('does not silently replace official category probabilities with different card weights', () => {
    const dataset = mixedDataset();
    dataset.rules.slots[0].entries[0].weight = 40;
    expect(validateDataset(dataset).valid).toBe(false);
  });

  it('blocks quarantine assets, unverified sources, and undocumented shared artwork', () => {
    const dataset = mixedDataset();
    dataset.imageAssets[0].usageBasis = 'quarantine';
    expect(getReleaseReadiness(dataset).ready).toBe(false);
    dataset.imageAssets[0].usageBasis = 'permission';
    dataset.evidence[1].reviewStatus = 'unverified';
    expect(getReleaseReadiness(dataset).ready).toBe(false);
    dataset.evidence[1].reviewStatus = 'verified';
    dataset.cards[1].artworkKey = dataset.cards[0].artworkKey;
    expect(getReleaseReadiness(dataset).reasons.join(' ')).toMatch(/共享插画/);
  });

  it('rejects cyclic derived image provenance', () => {
    const dataset = mixedDataset();
    dataset.imageAssets[0].kind = 'derived-visual';
    dataset.cards[0].imageKind = 'derived-visual';
    dataset.imageAssets[0].derivedFrom = 'b';
    dataset.imageAssets[1].kind = 'derived-visual';
    dataset.cards[1].imageKind = 'derived-visual';
    dataset.imageAssets[1].derivedFrom = 'a';
    expect(validateDataset(dataset).errors.join(' ')).toMatch(/循环/);
  });

  it('cannot bypass verified image provenance through legacy image URLs or artwork aliases', () => {
    const dataset = mixedDataset();
    dataset.cards[0].imageUrl = 'https://example.org/unverified-replacement.webp';
    expect(getReleaseReadiness(dataset).reasons.join(' ')).toMatch(/展示图/);
    delete dataset.cards[0].imageUrl;
    dataset.imageAssets[1].sha256 = dataset.imageAssets[0].sha256;
    expect(getReleaseReadiness(dataset).reasons.join(' ')).toMatch(/插画标识不一致/);
  });

  it('requires every real catalog card to be selectable from the current packaging pool', () => {
    const dataset = mixedDataset();
    dataset.cards.push({
      ...dataset.cards[0],
      id: 'never-drawn',
      artworkKey: 'never-drawn',
      imageAssetId: 'never-drawn-image',
    });
    dataset.imageAssets.push({
      ...dataset.imageAssets[0],
      id: 'never-drawn-image',
      sha256: 'd'.repeat(64),
      url: '/never-drawn.webp',
    });
    expect(validateDataset(dataset).valid).toBe(true);
    expect(getReleaseReadiness(dataset).reasons.join(' ')).toMatch(/完整可抽取卡池/);
    expect(() => generateOpening(dataset, { mode: 'real' })).toThrow(/真实模式尚未开放/);
  });

  it('compares source hashes case-insensitively when enforcing shared artwork identity', () => {
    const dataset = mixedDataset();
    dataset.imageAssets[1].sha256 = dataset.imageAssets[0].sha256.toUpperCase();
    expect(validateDataset(dataset).valid).toBe(true);
    expect(getReleaseReadiness(dataset).reasons.join(' ')).toMatch(/插画标识不一致/);
  });
});
