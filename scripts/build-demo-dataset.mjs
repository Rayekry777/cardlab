import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { format, resolveConfig } from 'prettier';

const manifest = JSON.parse(
  await readFile(
    new URL('../static/previews/topps-2025-26/manifest.json', import.meta.url),
    'utf8',
  ),
);
const samples = manifest.cards.filter((card) => card.orientation === 'portrait');
if (samples.length < 4 || manifest.privatePreview !== true || manifest.publicReuseCleared !== false)
  throw new Error(
    'Preview requires sourced real card faces and their unresolved public reuse status.',
  );
const version = '2026.11.18-nba-preview.1';
const backUrl = '/previews/cardlab-preview-back.svg';
const digest = (data) => createHash('sha256').update(data).digest('hex');
const imageAssets = [];
for (const card of samples) {
  if (!card.imageUrl?.startsWith('/previews/topps-2025-26/'))
    throw new Error(`Unexpected path: ${card.id}`);
  const sha256 = digest(await readFile(new URL(`../static${card.imageUrl}`, import.meta.url)));
  if (sha256 !== card.sha256) throw new Error(`Card face hash mismatch: ${card.id}`);
  imageAssets.push({
    id: `preview-${card.id}`,
    url: card.imageUrl,
    sourceUrl: card.sourceUrl,
    usageBasis: 'unknown',
    rightsCleared: false,
    sha256,
    kind: 'real-scan',
  });
}
imageAssets.push({
  id: 'preview-back',
  url: backUrl,
  sourceUrl: '/previews/',
  usageBasis: 'original',
  rightsCleared: true,
  sha256: digest(await readFile(new URL(`../static${backUrl}`, import.meta.url))),
  kind: 'original-demo',
});
const previewFinish = (card) =>
  card.variant === 'Base'
    ? 'chrome'
    : /SuperFractor/i.test(card.variant ?? '')
      ? 'prism'
      : 'refractor';
const dataset = {
  schemaVersion: 1,
  mode: 'demo',
  version,
  preview: {
    privateOnly: true,
    publicReuseCleared: false,
    artwork: 'publisher-promotional',
    probabilities: 'visual-demo',
    back: 'generic-original',
    sourceManifestUrl: '/previews/topps-2025-26/manifest.json',
  },
  product: {
    id: 'cardlab-topps-chrome-nba-preview',
    name: '2025–26 Topps Chrome',
    category: 'basketball',
    brand: 'Topps',
    series: 'Chrome Basketball',
    season: '2025–26',
    language: 'en',
    market: 'local-preview',
    packaging: 'CARDLAB-VISUAL-PREVIEW',
    packSize: 4,
    demo: true,
    description:
      '真实 Topps Chrome NBA 产品宣传卡图，仅供本地视觉预览。每包四张在样卡内独立等概率抽取，允许重复，不代表 Hobby 卡池或官方爆率。背面为明确标注的 CardLab 通用预览卡背；动态闪膜为通用视觉模拟。公开复用范围尚未确认。',
  },
  cards: samples.map((card) => ({
    id: card.id,
    name: card.name,
    number: card.number,
    rarity: [card.subset, card.variant]
      .filter((value, index, values) => value && values.indexOf(value) === index)
      .join(' · '),
    materialId: previewFinish(card),
    variantId: card.id,
    artworkKey: card.id,
    imageAssetId: `preview-${card.id}`,
    backImageAssetId: 'preview-back',
    imageKind: 'real-scan',
    imageUrl: card.imageUrl,
    backImageUrl: backUrl,
    description:
      '真实产品宣传卡图；身份与卡号对照官方清单，未确认的平行版本不猜填。动态闪膜为通用视觉模拟，背面为通用预览卡背。',
  })),
  materials: [
    { id: 'chrome', name: 'Chrome 通用光效', effect: 'foil', colors: ['#dce1df'] },
    { id: 'refractor', name: 'Refractor 通用光效', effect: 'holo', colors: ['#a4d2ff', '#e0b8ff'] },
    { id: 'prism', name: 'Prism 通用光效', effect: 'prism', colors: ['#d2b4ff', '#c2f0da'] },
  ],
  imageAssets,
  rules: {
    modelVersion: 'authentic-art-visual-preview-v1',
    kind: 'slot-weighted',
    independentPacks: true,
    slots: [
      {
        id: 'preview',
        label: '真实卡图视觉预览',
        count: 4,
        semantics: 'weighted-card-per-slot',
        entries: samples.map((card) => ({ cardId: card.id, weight: 1 })),
        basis: 'assumed',
        evidenceIds: ['preview-model'],
      },
    ],
  },
  evidence: [
    {
      id: 'preview-model',
      title: '真实卡图视觉预览分布',
      type: 'assumption',
      publisher: 'CardLab',
      retrievedAt: '2026-11-18',
      excerpt: `四个卡位各自在 ${samples.length} 张真实宣传样卡中独立等概率抽取，允许重复；只用于验证开包与材质，不代表实体 Hobby 的完整卡池、赔率或装盒分布。`,
      reviewStatus: 'verified',
      productId: 'cardlab-topps-chrome-nba-preview',
      packaging: 'CARDLAB-VISUAL-PREVIEW',
      event: 'model-assumption',
    },
  ],
  coverage: {
    cardsComplete: false,
    materialsComplete: false,
    packRulesComplete: false,
    probabilitiesComplete: false,
    rightsCleared: false,
  },
};
await mkdir(new URL('../static/data/products/', import.meta.url), { recursive: true });
const json = await format(JSON.stringify(dataset), {
  ...(await resolveConfig(new URL('../src/lib/data/demo.json', import.meta.url))),
  parser: 'json',
});
await writeFile(new URL('../src/lib/data/demo.json', import.meta.url), json);
await writeFile(new URL('../static/data/products/nba-visual-preview.json', import.meta.url), json);
await writeFile(
  new URL('../static/data/catalog.json', import.meta.url),
  JSON.stringify(
    {
      schemaVersion: 1,
      updatedAt: '2026-11-18',
      privatePreview: true,
      products: [
        {
          id: dataset.product.id,
          mode: 'demo',
          datasetUrl: '/data/products/nba-visual-preview.json',
          version,
        },
      ],
      realReleaseManifest: '/data/current.json',
    },
    null,
    2,
  ) + '\n',
);
console.log(
  `Built ${samples.length} authentic promotional card faces for local visual preview. Real odds remain unavailable.`,
);
