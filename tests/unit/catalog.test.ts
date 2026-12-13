import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { demoDataset, loadPublishedDataset, toExperienceCard } from '../../src/lib/catalog';
import { generateOpening, validateDataset, type ProductDataset } from '../../src/lib/domain';

afterEach(() => vi.unstubAllGlobals());
describe('shipped catalog and publication boundary', () => {
  it('publishes the sourced base checklist for research while refusing it as a playable dataset', () => {
    const candidate = JSON.parse(
      readFileSync(
        new URL(
          '../../static/data/candidates/topps-chrome-basketball-2025-26-base-checklist.json',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    expect(candidate).toMatchObject({
      scope: 'series-base-checklist',
      status: 'candidate',
      hobbyEligibility: 'unverified',
      notPlayable: true,
      baseSetCount: 299,
      source: {
        sha256: 'd63c903fd5609901be188aca3424830c50d4e75c5dca77cf7c4ca1d98abac955',
        pageCount: 28,
      },
    });
    expect(candidate.cards.map((card: { number: string }) => card.number)).toEqual(
      Array.from({ length: 300 }, (_, index) => String(index + 1)).filter(
        (number) => number !== '226',
      ),
    );
    expect(candidate.cards.find((card: { number: string }) => card.number === '266')).toMatchObject(
      { name: 'Yang Hansen', rookie: true, sourcePage: 6 },
    );
    expect(validateDataset(candidate).valid).toBe(false);
    expect(() => generateOpening(candidate as ProductDataset, { mode: 'real' })).toThrow(
      /数据集无效/,
    );
  });
  it('passes the reviewed mask and texture from both catalog cards and saved results to the renderer', () => {
    const dataset = structuredClone(demoDataset);
    for (const material of dataset.materials) {
      material.maskUrl = '/textures/reviewed-mask.png';
      material.textureUrl = '/textures/reviewed-texture.png';
    }
    const card = dataset.cards.find((item) => item.materialId === dataset.materials[0].id)!;
    expect(toExperienceCard(card, dataset)).toMatchObject({
      foilMaskUrl: '/textures/reviewed-mask.png',
      textureUrl: '/textures/reviewed-texture.png',
    });
    const opening = generateOpening(dataset, { seed: 'reviewed-texture' });
    const saved = opening.cards[0];
    expect(toExperienceCard(saved)).toMatchObject({
      foilMaskUrl: '/textures/reviewed-mask.png',
      textureUrl: '/textures/reviewed-texture.png',
    });
  });
  it('shows authentic promotional artwork while keeping preview weights separate from real odds', () => {
    expect(validateDataset(demoDataset)).toEqual({ valid: true, errors: [] });
    const opening = generateOpening(demoDataset, { seed: 'shipped-demo' });
    expect(opening.mode).toBe('demo');
    expect(opening.cards).toHaveLength(4);
    expect(opening.cards.every((card) => card.imageKind === 'real-scan')).toBe(true);
    expect(demoDataset.preview).toMatchObject({ privateOnly: true, publicReuseCleared: false });
    expect(demoDataset.coverage).toMatchObject({
      probabilitiesComplete: false,
      rightsCleared: false,
    });
    expect(demoDataset.rules.slots.every((slot) => slot.basis === 'assumed')).toBe(true);
    for (const card of demoDataset.cards) {
      const asset = demoDataset.imageAssets.find((item) => item.id === card.imageAssetId)!;
      expect(asset.rightsCleared).toBe(false);
      expect(asset.sourceUrl).toBe('https://www.blowoutcards.net/images/ss/25tpchrBKbls.pdf');
    }
  });
  it('keeps unpublished real products closed without displaying a false error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ mode: 'unpublished' }))),
    );
    expect(await loadPublishedDataset()).toBeNull();
  });
  it('refuses an external or traversal-like release location before fetching it', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          mode: 'real',
          version: 'v1',
          datasetUrl: 'https://external.invalid/data.json',
          sha256: 'a'.repeat(64),
        }),
      ),
    );
    vi.stubGlobal('fetch', fetcher);
    await expect(loadPublishedDataset()).rejects.toThrow(/发布清单/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('rejects tampered release bytes even if they are otherwise parseable JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              mode: 'real',
              version: 'v1',
              datasetUrl: '/data/releases/v1/dataset.json',
              sha256: 'a'.repeat(64),
            }),
          ),
        )
        .mockResolvedValueOnce(new Response(JSON.stringify(demoDataset))),
    );
    await expect(loadPublishedDataset()).rejects.toThrow(/完整性/);
  });
});
