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
export async function preparePhoto(source: File | string, fit = true, lossless = false) {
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
    if (lossless) {
      const png = canvas.toDataURL('image/png');
      if (png.length >= 34_000_000 || png === 'data:,')
        throw Error('无损图层过大，请先在本机缩小尺寸');
      return png;
    }
    return canvas.toDataURL('image/webp', 0.94);
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(url);
  }
}

export type EditRegion = [number, number, number, number];
export function repairBounds(region: EditRegion, width: number, height: number) {
  const [left, top, right, bottom] = region;
  if (
    !region.every((n) => Number.isInteger(n) && n >= 0 && n <= 100) ||
    (left === 0 && top === 0 && right === 100 && bottom === 100)
  )
    throw Error('请划定局部修复范围，不能开放整张卡');
  const x = Math.floor((width * left) / 100),
    y = Math.floor((height * top) / 100);
  const w = Math.floor((width * right) / 100) - x,
    h = Math.floor((height * bottom) / 100) - y;
  if (w <= 0 || h <= 0) throw Error('可编辑范围为空，请检查边界');
  return { x, y, w, h };
}
export function candidateFrame(
  width: number,
  height: number,
  targetWidth: number,
  targetHeight: number,
  repair: boolean,
) {
  if (
    ![width, height, targetWidth, targetHeight].every(
      (n) => Number.isSafeInteger(n) && n > 0 && n <= 20_000,
    ) ||
    width * height > 52_000_000 ||
    Math.abs(width / height / (targetWidth / targetHeight) - 1) > (repair ? 0.02 : 0.09)
  )
    throw Error('结果尺寸或比例不匹配，请核对横竖版');
  if (repair) {
    if (width < targetWidth || height < targetHeight) throw Error('精修图的分辨率不能低于原稿');
    return {
      width: targetWidth,
      height: targetHeight,
      x: 0,
      y: 0,
      w: targetWidth,
      h: targetHeight,
    };
  }
  // Fit the complete raster inside the target aspect. Never crop or upscale a reply.
  const frameWidth = Math.max(width, Math.round((height * targetWidth) / targetHeight));
  const frameHeight = Math.max(height, Math.round((width * targetHeight) / targetWidth));
  if (frameWidth * frameHeight > 52_000_000) throw Error('校正后的图层过大');
  return {
    width: frameWidth,
    height: frameHeight,
    x: Math.floor((frameWidth - width) / 2),
    y: Math.floor((frameHeight - height) / 2),
    w: width,
    h: height,
  };
}
function surface(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('浏览器无法校正此图，请保留原稿');
  return ctx;
}
export async function registerCandidate(
  image: string,
  bitmap: HTMLImageElement,
  input: string,
  width: number,
  height: number,
  region: EditRegion | null,
) {
  const frame = candidateFrame(bitmap.width, bitmap.height, width, height, !!region);
  const original = input ? await loadImage(input) : undefined;
  const bounds = region ? repairBounds(region, width, height) : undefined;
  let corrected = image;
  let result = bitmap;
  if (bounds || frame.width !== bitmap.width || frame.height !== bitmap.height) {
    const ctx = surface(frame.width, frame.height);
    if (bounds) {
      if (!original || original.width !== width || original.height !== height)
        throw Error('精修参考图已变更');
      ctx.drawImage(original, 0, 0);
      ctx.beginPath();
      ctx.rect(bounds.x, bounds.y, bounds.w, bounds.h);
      ctx.clip();
      ctx.clearRect(bounds.x, bounds.y, bounds.w, bounds.h);
    }
    ctx.drawImage(bitmap, frame.x, frame.y, frame.w, frame.h);
    corrected = ctx.canvas.toDataURL('image/png');
    if (corrected === 'data:,' || corrected.length >= 34_000_000)
      throw Error('校正图过大，请缩小候选后重试');
    result = await loadImage(corrected);
  }
  let difference: string | undefined;
  if (original) {
    const scale = Math.min(1, 640 / Math.max(frame.width, frame.height));
    const w = Math.max(1, Math.round(frame.width * scale)),
      h = Math.max(1, Math.round(frame.height * scale));
    const ctx = surface(w, h);
    ctx.drawImage(original, 0, 0, w, h);
    const a = ctx.getImageData(0, 0, w, h);
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(result, 0, 0, w, h);
    const b = ctx.getImageData(0, 0, w, h);
    for (let i = 0; i < a.data.length; i += 4) {
      const alpha = Math.abs(a.data[i + 3] - b.data[i + 3]);
      for (let j = i; j < i + 3; j++)
        a.data[j] = Math.max(alpha, Math.abs(a.data[j] - b.data[j])) * 3;
      a.data[i + 3] = 255;
    }
    ctx.putImageData(a, 0, 0);
    difference = ctx.canvas.toDataURL();
  }
  return { image: corrected, frame, difference, bounds };
}
export async function detect(src: string) {
  const { segment } = await import('./segment');
  return segment(await loadImage(src));
}
