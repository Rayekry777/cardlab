import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { generateOpening, getReleaseReadiness, validateDataset } from '../../src/lib/domain';
import type { ProductDataset } from '../../src/lib/domain';

describe('shipped browser demonstration', () => {
  it('preserves the bytes and identity evidence of every real promotional face', () => {
    const manifest = JSON.parse(
      readFileSync(
        new URL('../../static/previews/topps-2025-26/manifest.json', import.meta.url),
        'utf8',
      ),
    );
    const dataset = JSON.parse(
      readFileSync(new URL('../../src/lib/data/demo.json', import.meta.url), 'utf8'),
    ) as ProductDataset;
    expect(dataset.cards).toHaveLength(10);
    for (const card of dataset.cards) {
      const sample = manifest.cards.find((item: { id: string }) => item.id === card.id);
      expect(sample.orientation).toBe('portrait');
      expect(sample.identityEvidence.matches.length).toBeGreaterThan(0);
      expect(card).toMatchObject({
        name: sample.name,
        number: sample.number,
        imageKind: 'real-scan',
      });
      const bytes = readFileSync(new URL(`../../static${card.imageUrl}`, import.meta.url));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(sample.sha256);
      expect(card.backImageUrl).toBe('/previews/cardlab-preview-back.svg');
    }
  });
  it('validates the actual bundled and static data, draws four cards, and stays gated from real mode', () => {
    const bundled: unknown = JSON.parse(
      readFileSync(new URL('../../src/lib/data/demo.json', import.meta.url), 'utf8'),
    );
    const publicCopy: unknown = JSON.parse(
      readFileSync(
        new URL('../../static/data/products/nba-visual-preview.json', import.meta.url),
        'utf8',
      ),
    );
    expect(publicCopy).toEqual(bundled);
    expect(validateDataset(bundled)).toEqual({ valid: true, errors: [] });
    const dataset = bundled as ProductDataset;
    const result = generateOpening(dataset, {
      id: 'shipped-demo-test',
      seed: 'shipped-demo-seed',
      mode: 'demo',
    });
    expect(result.cards).toHaveLength(4);
    expect(result.mode).toBe('demo');
    expect(
      result.cards.every((card) => dataset.cards.some((source) => source.id === card.id)),
    ).toBe(true);
    expect(getReleaseReadiness(dataset).ready).toBe(false);
  });
});
