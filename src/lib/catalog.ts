import rawDemo from './data/demo.json';
import type { Card, Material, OpeningCard, ProductDataset } from './domain';
import { getReleaseReadiness, validateDataset } from './domain';
import type { ExperienceCard } from './experience/types';

export const demoDataset = rawDemo as ProductDataset;
export const nbaProduct = {
  id: 'topps-chrome-basketball-2025-26-hobby',
  name: '2025–26 Topps Chrome',
  subtitle: 'Basketball · Hobby',
  sku: 'FGC006465-DB',
  cardsPerPack: 4,
  packsPerBox: 20,
  baseSetCount: 299,
  url: 'https://www.topps.com/products/2025-26-topps-chrome%C2%AE-basketball-hobby-box',
  status: '素材准备中',
  note: '已整理官方基础卡清单候选；Hobby 适用变体、赔率及可公开使用的卡面仍待补齐。299 张基础卡不代表完整 Hobby 卡池。',
};

export function toExperienceCard(
  card: Card | OpeningCard,
  dataset: ProductDataset = demoDataset,
): ExperienceCard {
  const material: Material | undefined =
    'material' in card
      ? card.material
      : dataset.materials.find((item) => item.id === card.materialId);
  return {
    id: card.id,
    name: card.name,
    subtitle: card.rarity,
    number: card.number,
    frontUrl:
      card.imageUrl ?? dataset.imageAssets.find((item) => item.id === card.imageAssetId)?.url,
    backUrl:
      card.backImageUrl ??
      dataset.imageAssets.find((item) => item.id === card.backImageAssetId)?.url,
    material:
      material?.effect === 'prism' ? 'prism' : material?.effect === 'holo' ? 'refractor' : 'chrome',
    accent: material?.colors?.[0],
    foilMaskUrl: material?.maskUrl,
    textureUrl: material?.textureUrl,
    imageKind: card.imageKind,
    derivedVisual: card.imageKind === 'derived-visual',
  };
}

/** Only immutable, same-origin releases with a verified hash can enable real mode. */
export async function loadPublishedDataset(): Promise<ProductDataset | null> {
  const response = await fetch('/data/current.json', { cache: 'no-cache' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('真实产品数据暂时不可用，已保留演示体验。');
  const manifest = await response.json();
  if (manifest.mode === 'unpublished') return null;
  if (
    manifest.mode !== 'real' ||
    typeof manifest.datasetUrl !== 'string' ||
    !/^\/data\/releases\/[a-zA-Z0-9._-]+\/dataset\.json$/.test(manifest.datasetUrl) ||
    !/^[a-f\d]{64}$/.test(manifest.sha256)
  )
    throw new Error('产品发布清单未通过校验。');
  const datasetResponse = await fetch(manifest.datasetUrl);
  if (!datasetResponse.ok) throw new Error('产品数据加载失败。');
  const text = await datasetResponse.text();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const actual = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  if (actual !== manifest.sha256) throw new Error('产品数据完整性校验失败。');
  const dataset: unknown = JSON.parse(text);
  if (!validateDataset(dataset).valid || !getReleaseReadiness(dataset as ProductDataset).ready)
    throw new Error('真实产品尚未满足发布条件。');
  const valid = dataset as ProductDataset;
  if (valid.version !== manifest.version) throw new Error('产品版本不一致。');
  return valid;
}

export function downloadText(text: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
