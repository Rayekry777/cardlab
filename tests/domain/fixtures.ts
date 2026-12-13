import type { ProductDataset } from '../../src/lib/domain';

export function demoDataset(): ProductDataset {
  return {
    schemaVersion: 1,
    mode: 'demo',
    version: 'demo-1',
    product: {
      id: 'cardlab-demo',
      name: 'CardLab 演示包',
      category: 'basketball',
      brand: 'CardLab',
      series: 'Studio',
      language: 'zh-CN',
      market: 'demo',
      packaging: 'demo-four-card',
      packSize: 4,
      demo: true,
    },
    materials: [
      { id: 'matte', name: '纸卡', effect: 'matte' },
      { id: 'holo', name: '全息', effect: 'holo' },
    ],
    cards: [
      {
        id: 'a',
        name: 'A',
        number: '001',
        rarity: 'Base',
        materialId: 'matte',
        variantId: 'base',
        artworkKey: 'a',
      },
      {
        id: 'b',
        name: 'B',
        number: '002',
        rarity: 'Base',
        materialId: 'matte',
        variantId: 'base',
        artworkKey: 'b',
      },
      {
        id: 'c',
        name: 'C',
        number: '003',
        rarity: 'Rare',
        materialId: 'holo',
        variantId: 'holo',
        artworkKey: 'c',
      },
    ],
    imageAssets: [],
    rules: {
      modelVersion: 'engine-v1-demo',
      kind: 'slot-weighted',
      independentPacks: true,
      slots: [
        {
          id: 'base',
          label: '基础卡位',
          count: 3,
          semantics: 'weighted-card-per-slot',
          basis: 'assumed',
          evidenceIds: ['assumption'],
          entries: [
            { cardId: 'a', weight: 1 },
            { cardId: 'b', weight: 3 },
          ],
        },
        {
          id: 'special',
          label: '闪卡位',
          count: 1,
          semantics: 'weighted-card-per-slot',
          basis: 'assumed',
          evidenceIds: ['assumption'],
          entries: [
            { cardId: 'b', weight: 9 },
            { cardId: 'c', weight: 1 },
          ],
        },
      ],
    },
    evidence: [
      {
        id: 'assumption',
        title: '演示规则',
        type: 'assumption',
        excerpt: '演示权重，不代表任何真实产品。',
      },
    ],
    coverage: {
      cardsComplete: false,
      materialsComplete: true,
      packRulesComplete: false,
      probabilitiesComplete: false,
      rightsCleared: false,
    },
  };
}

/** A deliberately synthetic, fully evidenced fixture; never shipped as real data. */
export function mixedDataset(): ProductDataset {
  const dataset = demoDataset();
  dataset.mode = 'real';
  dataset.product.demo = false;
  dataset.coverage = {
    cardsComplete: true,
    materialsComplete: true,
    packRulesComplete: true,
    probabilitiesComplete: true,
    rightsCleared: true,
  };
  const common = {
    productId: dataset.product.id,
    packaging: dataset.product.packaging,
    url: 'https://example.org/fixture',
    retrievedAt: '2026-11-18T00:00:00.000Z',
    excerpt: 'Synthetic source text used only inside unit tests.',
    reviewStatus: 'verified' as const,
  };
  dataset.evidence = [
    {
      ...common,
      id: 'structure',
      title: 'Fixture structure',
      type: 'official',
      event: 'pack-structure',
    },
    {
      ...common,
      id: 'category',
      title: 'Fixture category',
      type: 'official',
      event: 'category-per-slot',
    },
    {
      ...common,
      id: 'assumption',
      title: 'Uniform model',
      type: 'assumption',
      event: 'model-assumption',
    },
  ];
  dataset.rules.slots = [
    {
      id: 'all',
      label: 'Fixture slot',
      count: 4,
      semantics: 'weighted-card-per-slot',
      basis: 'mixed',
      evidenceIds: ['category', 'assumption'],
      entries: [
        { cardId: 'a', weight: 4 },
        { cardId: 'b', weight: 4 },
        { cardId: 'c', weight: 2 },
      ],
      categoryRules: [
        {
          id: 'base',
          label: 'Base',
          cardIds: ['a', 'b'],
          probability: 0.8,
          evidenceIds: ['category'],
          withinCategory: 'uniform-assumption',
        },
        {
          id: 'rare',
          label: 'Rare',
          cardIds: ['c'],
          probability: 0.2,
          evidenceIds: ['category'],
          withinCategory: 'uniform-assumption',
        },
      ],
    },
  ];
  dataset.imageAssets = dataset.cards.map((card) => ({
    id: card.id,
    url: `/fixture/${card.id}.webp`,
    sourceUrl: `https://example.org/${card.id}`,
    usageBasis: 'permission',
    rightsCleared: true,
    sha256: card.id.repeat(64),
    kind: 'real-scan',
  }));
  for (const card of dataset.cards) {
    card.imageAssetId = card.id;
    card.imageKind = 'real-scan';
  }
  return dataset;
}
