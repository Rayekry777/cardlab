import type { SelfieSegmentation } from '@mediapipe/selfie_segmentation';
type Segmenter = typeof SelfieSegmentation;
// Import as local assets so scripts, WASM and weights never leave the same origin.
const files = import.meta.glob<string>(
  '/node_modules/@mediapipe/selfie_segmentation/selfie_segmentation*',
  { query: '?url&no-inline', import: 'default', eager: true },
);
function resource(file: string) {
  const url = files['/node_modules/@mediapipe/selfie_segmentation/' + file];
  if (!url) throw new Error('本地分割资源缺失 ' + file);
  return new URL(url, location.href).href;
}
let model: Promise<SelfieSegmentation> | undefined;
async function start() {
  const root = window as typeof window & { SelfieSegmentation?: Segmenter };
  if (!root.SelfieSegmentation)
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = resource('selfie_segmentation.js');
      script.onload = () => resolve();
      script.onerror = () => reject(Error('无法加载本机分割模型'));
      document.head.append(script);
    });
  const engine = new root.SelfieSegmentation!({ locateFile: resource });
  engine.setOptions({ modelSelection: 0, selfieMode: false });
  await engine.initialize();
  return engine;
}
let queue: Promise<unknown> = Promise.resolve();
export function segment(image: HTMLImageElement | HTMLCanvasElement) {
  const pending = queue.then(async () => {
    const engine = await (model ??= start());
    const c = document.createElement('canvas');
    c.width = 768;
    c.height = Math.round((c.width * image.height) / image.width);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    engine.onResults((r) => ctx.drawImage(r.segmentationMask, 0, 0, c.width, c.height));
    await engine.send({ image });
    const pixels = ctx.getImageData(0, 0, c.width, c.height);
    let n = 0;
    for (let i = 3; i < pixels.data.length; i += 4) {
      const a = Math.min(255, Math.max(0, (pixels.data[i] - 55) * 1.8));
      if (a > 127) n++;
      pixels.data[i] = a;
      pixels.data[i - 1] = pixels.data[i - 2] = pixels.data[i - 3] = 255;
    }
    const area = n / (c.width * c.height);
    if (area < 0.018 || area > 0.94) throw Error('人物边缘需要手工标注');
    ctx.putImageData(pixels, 0, 0);
    return c.toDataURL('image/png');
  });
  queue = pending.catch(() => {});
  return pending;
}
