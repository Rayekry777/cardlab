import { describe, expect, it, vi } from 'vitest';
import { galleryDisplayRecord } from '../../scripts/gallery-display';
import type { CollectedCard, OpeningCard } from '../../src/lib/domain';
import { hobbyBaseCards, hobbyMaterials, hobbyProduct } from '../../src/lib/hobby';
import { openingFace, roomEntries } from '../../src/lib/nba-catalog';

const edwards: OpeningCard = {
  ...hobbyBaseCards.find((card) => card.number === '151')!,
  material: hobbyMaterials[0],
  slotId: 'table-1',
};

function holding(card: OpeningCard, count: number, version: string): CollectedCard {
  return {
    card,
    count,
    key: card.id + version,
    productId: hobbyProduct.id,
    mode: 'real',
    datasetVersion: version,
    firstOpenedAt: '2026-11-19',
    lastOpenedAt: '2026-11-19',
  };
}

describe('NBA gallery', () => {
  it('ships source attribution and the restored scan comparison but drops private audit fields', () => {
    const backArt = {
      source: 'Private binder',
      originalUrl: '/original.jpg',
      treatment: 'ai-restored' as const,
      publicDisplay: false,
      scanSha256: 'digest',
      reviewNote: 'Private review',
    };
    const disk = {
      id: 'base:1',
      backArt,
      backUrl: '/restored.png',
      backThumbnailUrl: '/small.webp',
      backWidth: 900,
      backHeight: 650,
      reviewNote: 'Private review',
      originalImageUrl: 'private-url',
    };
    expect(JSON.parse(JSON.stringify(galleryDisplayRecord(disk)))).toEqual({
      id: disk.id,
      backUrl: disk.backUrl,
      backThumbnailUrl: disk.backThumbnailUrl,
      backWidth: 900,
      backHeight: 650,
      backArt: {
        source: 'Private binder',
        originalUrl: '/original.jpg',
        treatment: 'ai-restored',
        publicDisplay: false,
      },
    });
    expect(galleryDisplayRecord({ frontUrl: '/front.jpg', source: 'Legacy binder' }).source).toBe(
      'Legacy binder',
    );
    expect(disk.backArt.reviewNote).toBe('Private review');
  });
  it('lists the official 299 in printed order with separate same-player parallels', () => {
    const entries = roomEntries([]);
    const base = entries.filter((item) => item.group === 'base');
    expect(base.map((c) => Number(c.number))).toEqual(
      Array.from({ length: 300 }, (_, i) => i + 1).filter((n) => n !== 226),
    );
    expect(entries.every((item) => item.owned === 0)).toBe(true);
    const frozen = entries.find((c) => c.id === 'base-frozenfractor:25');
    expect(frozen?.frontUrl).toBeTruthy();
    expect(entries.find((c) => c.id === 'base:25')?.frontUrl).not.toBe(frozen?.frontUrl);
  });
  it('joins approved images by edition across release versions and isolates preview saves', () => {
    const records = [
      holding(edwards, 1, 'v1'),
      holding(edwards, 2, 'v2'),
      { ...holding(edwards, 9, 'old'), mode: 'demo' as const },
    ];
    const card = roomEntries(records).find((c) => c.id === edwards.id)!;
    expect(card.owned).toBe(3);
    expect(openingFace(edwards).frontUrl).toBe(card.frontUrl);
    expect(card.thumbnailUrl).not.toBe(card.frontUrl);
  });
  it('links the Hobby sell sheet to the exact pictured insert on both screens', () => {
    const insert = { ...edwards, id: 'tall-tales-superfractor:TT-16' };
    const card = roomEntries([]).find((c) => c.id === insert.id)!;
    expect(card).toMatchObject({
      group: 'special',
      name: 'Cooper Flagg',
      material: 'prism',
      owned: 0,
    });
    expect(card.frontUrl).toBeTruthy();
    expect(card.sourceUrl).toMatch(/^https:\/\//);
    expect(openingFace(insert).frontUrl).toBe(card.frontUrl);
  });
  it('retains an unpictured special in the room without borrowing the base image', () => {
    const variant = [
      'base-refractor-black-wave',
      'base-refractor-red-wave',
      'base-refractor-purple-wave',
    ].find(
      (candidate) =>
        !roomEntries([]).some((card) => card.id === candidate + ':151' && card.frontUrl),
    )!;
    const insert = { ...edwards, variantId: variant, id: variant + ':151' };
    const card = roomEntries([holding(insert, 2, 'v1')]).find((c) => c.id === insert.id);
    expect(card).toMatchObject({ group: 'special', owned: 2, name: 'Anthony Edwards' });
    expect(card?.frontUrl).toBeUndefined();
    expect(card?.baseReference).toMatchObject({
      name: edwards.name,
      number: edwards.number,
      thumbnailUrl: expect.any(String),
    });
    expect(openingFace({ ...insert, name: 'Different player' }).baseReference).toBeUndefined();
    expect(openingFace({ ...insert, id: 'unknown:151' }).baseReference).toBeUndefined();
  });
  it('merges a separately cleared back with the correct local front and keeps the grant on its side', async () => {
    const scan = '/nba-art/fixture-back.png';
    const source = 'https://example.org/fixture';
    const backArt = {
      source,
      sourceUrl: source,
      originalUrl: scan,
      treatment: 'original',
      publicDisplay: true,
      permissionReference: 'Test grant',
    };
    vi.resetModules();
    vi.doMock('../../src/lib/data/nba-public-art.json', () => ({
      default: {
        cards: [
          {
            id: 'base:151',
            number: '151',
            name: edwards.name,
            team: edwards.team,
            material: 'chrome',
            subtitle: 'Base',
            backUrl: scan,
            backWidth: 800,
            backHeight: 1100,
            backArt,
          },
        ],
      },
    }));
    try {
      const catalog = await import('../../src/lib/nba-catalog');
      const entry = catalog.roomEntries([]).find((card) => card.id === 'base:151')!;
      expect(entry.frontUrl).toBeTruthy();
      expect(entry.frontArt?.publicDisplay).toBe(false);
      expect(entry.backArt).toEqual(backArt);
      expect(catalog.openingFace(edwards).backUrl).toBe(scan);
    } finally {
      vi.doUnmock('../../src/lib/data/nba-public-art.json');
      vi.resetModules();
    }
  });
});
