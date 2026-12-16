import {
  background,
  plate,
  reversePlate,
  templates,
  fullMask,
  stockFoil,
} from '../cards/templates';
import type { ExperienceCard } from '../experience/types';
import type { Finish } from '../render/material';

export interface Design {
  id: string;
  edition?: string;
  version: number;
  name: string;
  number: string;
  caption: string;
  series: number;
  color: string;
  source?: string;
  original?: string;
  background?: string;
  aiLayers?: Partial<Record<'background' | 'source' | 'texture' | 'back', string>>;
  back?: string;
  referenceBack?: string;
  mask?: string;
  hand?: string;
  subtract?: string;
  foil?: string;
  texture?: string;
  layered: boolean;
  label: boolean;
  locked: boolean;
  finish: Finish;
  x: number;
  y: number;
  zoom: number;
  labelY: number;
  tier: number;
  supply: number;
  weight: number;
  group: string;
  updated: number;
}
export function newDesign(n = 1): Design {
  return {
    id: crypto.randomUUID(),
    name: 'Rookie ' + n,
    number: String(n).padStart(2, '0'),
    caption: 'FIRST EDITION',
    series: 5,
    color: templates[5].color,
    layered: true,
    label: true,
    locked: false,
    version: 1,
    x: 0,
    y: 0,
    zoom: 1,
    labelY: 0,
    updated: Date.now(),
    tier: 0,
    group: '普通',
    weight: 1,
    supply: 0,
    finish: { kind: 2, gloss: 0.92, roughness: 0.25, relief: 0.55, depth: 0.7, tint: '#f7b257' },
  };
}
export function renderDesign(p: Design): ExperienceCard {
  const bg = p.background ?? background(p.series, p.color, !p.source);
  const compound = !!p.source && p.layered;
  const portrait = p.source && !p.layered;
  const ink = p.hand ?? p.mask;
  return {
    id: 'private:' + p.id,
    name: p.name,
    number: p.number,
    team: '原创',
    sourceId: p.edition,
    subtitle: p.caption,
    material: p.finish.kind === 0 ? 'chrome' : p.finish.kind === 1 ? 'refractor' : 'prism',
    frontUrl: portrait ? p.source : bg,
    backUrl:
      p.back ?? p.referenceBack ?? reversePlate(p.series, p.name, p.caption, p.number, p.color),
    layerUrl: compound ? p.source : undefined,
    layerMask: compound ? ink : undefined,
    transform: compound ? { x: p.x, y: p.y, zoom: p.zoom } : undefined,
    overlayUrl: p.label
      ? plate(p.series, p.name, p.caption, p.number, p.color, p.labelY)
      : undefined,
    foilMaskUrl: p.foil ?? (portrait ? (ink ? stockFoil : undefined) : fullMask),
    textureUrl: p.texture,
    inkMaskUrl: portrait ? ink : undefined,
    finish: p.finish,
    tier: p.tier,
    imageKind: 'original',
  };
}
export async function loadImage(url: string) {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}
export function originalData(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
export async function preparePhoto(source: File | string, fit = true) {
  if (
    typeof source !== 'string' &&
    (!/^image\/(jpeg|png|webp)$/.test(source.type) || source.size > 24 * 1024 * 1024)
  )
    throw Error('请选择 24 MB 以内的 JPG、PNG 或 WebP 图片');
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  try {
    const img = await loadImage(url);
    if (img.width * img.height > 52_000_000) throw Error('原图过大，请使用较小尺寸');
    const canvas = document.createElement('canvas'),
      ctx = canvas.getContext('2d')!;
    const scale = Math.min(1, 4200 / Math.max(img.width, img.height));
    const short = Math.min(
      3000,
      Math.max(1000, Math.floor(Math.min(img.width, (img.height * 5) / 7) / 5) * 5),
    );
    canvas.width = fit ? short : Math.round(img.width * scale);
    canvas.height = fit ? (short * 7) / 5 : Math.round(img.height * scale);
    const cover = Math.max(canvas.width / img.width, canvas.height / img.height);
    ctx.drawImage(
      img,
      (canvas.width - img.width * cover) / 2,
      (canvas.height - img.height * cover) / 2,
      img.width * cover,
      img.height * cover,
    );
    return canvas.toDataURL('image/webp', 0.94);
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(url);
  }
}
export async function detect(src: string) {
  const { segment } = await import('./segment');
  return segment(await loadImage(src));
}
