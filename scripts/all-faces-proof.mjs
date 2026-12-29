// Local full-catalogue smoke test. Screenshots measure visible thumbnail content,
// not OCR quality, the accuracy of a simulated print, or human approval.
import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { evidenceKey, batchOf } from './art-batches.mjs';

const root = new URL(process.env.CARDLAB_URL ?? 'http://127.0.0.1:5281');
assert(['127.0.0.1', 'localhost', '[::1]'].includes(root.hostname), 'Use a local Vite dev server');
const dir = 'var/qa/all-faces';
mkdirSync(dir, { recursive: true });
const audit = () => JSON.parse(readFileSync('var/cardlab/audit/current.json', 'utf8'));
const { rows, renderer } = audit();
assert.equal(rows.length, 24402);
assert.equal(new Set(rows.map((r) => r.key)).size, rows.length);
const faces = rows.map(({ key, batch, group, type }) => {
  assert.equal(batch, batchOf(group));
  return { key, batch, type };
});
const browser = await chromium.launch({ channel: process.env.CARDLAB_BROWSER_CHANNEL || 'chrome' });
const report = {
  evidence: evidenceKey({ rows, renderer }),
  renderer,
  browser: browser.version(),
  complete: false,
  errors: [],
  faces: 0,
  batches: {},
  samples: [],
  settled: [],
  checks: [],
};
const start = Date.now();
const size = 96;
let next = 0;
const save = () => {
  report.seconds = Math.round((Date.now() - start) / 1000);
  writeFileSync(dir + '/pending.json', JSON.stringify(report));
  renameSync(dir + '/pending.json', dir + '/results.json');
};
save();
async function worker() {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 1072 },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  });
  let offset;
  page.on('pageerror', (err) => report.errors.push({ offset, message: err.message }));
  const [runtime] = await Promise.all([
    page.waitForRequest((request) => new URL(request.url()).pathname.endsWith('/deps/svelte.js')),
    page.goto(new URL('/proof/', root).href),
  ]);
  await page.waitForLoadState('networkidle');
  await page.evaluate(async (runtime) => {
    const { mount, unmount, flushSync } = await import(runtime);
    const { default: Card } = await import('/src/lib/experience/HoloCard.svelte');
    const { catalogProof } = await import('/src/lib/nba-catalog.ts');
    const { checklist } = await import('/src/lib/cards/manifest.ts');
    const catalogue = new Map(Array.from(checklist(), (card) => [card.id, card]));
    const board = document.createElement('section');
    board.style.cssText =
      'position:fixed;inset:0;background:#1f242a;z-index:99999;display:grid;grid-template-columns:repeat(12,100px);grid-auto-rows:134px;pointer-events:none';
    document.body.append(board);
    const checked = new Map();
    const verify = async (src) => {
      if (!checked.has(src)) {
        const img = new Image();
        img.src = src;
        checked.set(
          src,
          img.decode().then(
            () => true,
            () => false,
          ),
        );
      }
      return checked.get(src);
    };
    let instances = [];
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 1072;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    window.renderFaces = async (entries) => {
      await Promise.all(instances.map((c) => unmount(c)));
      board.replaceChildren();
      instances = [];
      const cache = new Map();
      const views = entries.map(({ key, type }) => {
        const [id, side] = key.split('/');
        const back = side === 'back';
        if (!cache.has(id)) cache.set(id, catalogProof(catalogue.get(id)));
        const card = cache.get(id);
        const target = document.createElement('div');
        target.style.cssText =
          'width:100px;height:134px;display:grid;place-items:center;container-type:size';
        board.append(target);
        instances.push(
          mount(Card, {
            target,
            props: {
              preview: true,
              interactive: false,
              card,
              showBack: back,
              foilEnabled: false,
              reducedMotion: true,
            },
          }),
        );
        return { target, card, back, type };
      });
      flushSync();
      await document.fonts.ready;
      const checks = await Promise.all(
        views.map(async ({ target, card, back, type }) => {
          const side = target.querySelector(back ? '.card-back' : '.card-front');
          const img = side?.querySelector('img.card-image');
          if (!img || side.getAttribute('aria-hidden') !== 'false')
            return { error: 'missing visible image' };
          if (
            type !== (back ? (card.backSimulated ? 'simulation' : 'physical-card') : card.imageKind)
          )
            return { error: 'wrong source type' };
          const expected = back
            ? (card.backTileUrl ?? card.backThumbnailUrl ?? card.backPreviewUrl)
            : (card.galleryTileUrl ?? card.thumbnailUrl ?? card.galleryPreviewUrl);
          if (img.getAttribute('src') !== expected) return { error: 'unexpected fallback' };
          try {
            await Promise.all([...side.querySelectorAll('img')].map((el) => el.decode()));
            if (!back) {
              for (const src of [card.inkMaskUrl, card.foilMaskUrl, card.layerMask].filter(Boolean))
                if (!(await verify(src))) return { error: 'invalid mask' };
              const start = performance.now();
              while (
                target.querySelector('[data-ink="pending"]') &&
                performance.now() - start < 10000
              )
                await new Promise((resolve) => requestAnimationFrame(resolve));
              if (target.querySelector('[data-ink]:not([data-ink="ready"])'))
                return { error: 'ink registration failed' };
            }
          } catch {
            return { error: 'image decode failed' };
          }
          const w = img.naturalWidth,
            h = img.naturalHeight;
          if (!w || !h || !img.isConnected) return { error: 'invalid image' };
          const width = back ? card.backWidth : card.width;
          const height = back ? card.backHeight : card.height;
          if (width && height && w > h !== width > height)
            return { error: 'image orientation mismatch', w, h };
          return { w, h };
        }),
      );
      // decode() can resolve before Svelte applies onload's new aspect ratio.
      // Wait for that layout, retaining the first measurement for diagnosis.
      const first = [];
      const deadline = performance.now() + 1000;
      let boxes;
      do {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        flushSync();
        boxes = checks.map((result, i) => {
          if (result.error) return result;
          const el = views[i].target.querySelector('.holo-card');
          const { x, y, width, height } = el.getBoundingClientRect();
          const valid =
            Math.min(width, height) >= 35 && Math.abs(width / height - result.w / result.h) <= 0.02;
          if (!valid) first[i] ??= { width, height };
          return {
            ...result,
            first: first[i],
            x: Math.round(x),
            y: Math.round(y),
            width: Math.round(width),
            height: Math.round(height),
            ...(!valid ? { error: 'invalid layout' } : {}),
          };
        });
      } while (boxes.some((box) => box.error === 'invalid layout') && performance.now() < deadline);
      return boxes;
    };
    window.verifySheet = async ({ jpg, boxes }) => {
      const img = await createImageBitmap(
        await (await fetch('data:image/jpeg;base64,' + jpg)).blob(),
      );
      ctx.drawImage(img, 0, 0);
      img.close();
      return boxes.map(({ x, y, width, height, error }) => {
        if (error) return { error };
        const pixels = ctx.getImageData(x + 4, y + 4, width - 8, height - 8).data;
        let min = 255,
          max = 0,
          sum = 0,
          sq = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const light = (pixels[i] * 54 + pixels[i + 1] * 183 + pixels[i + 2] * 19) / 256;
          min = Math.min(min, light);
          max = Math.max(max, light);
          sum += light;
          sq += light * light;
        }
        const n = pixels.length / 4;
        const spread = Math.round(Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2)) * 10) / 10;
        return {
          width,
          height,
          spread,
          ...(spread < 4 || max - min < 30 ? { error: 'near-blank rendering' } : {}),
        };
      });
    };
  }, runtime.url());
  while (next < faces.length) {
    offset = next;
    next += size;
    const portion = faces.slice(offset, offset + size);
    const boxes = await page.evaluate((entries) => window.renderFaces(entries), portion);
    const jpg = await page.screenshot({ type: 'jpeg', quality: 80 });
    const results = await page.evaluate((input) => window.verifySheet(input), {
      jpg: jpg.toString('base64'),
      boxes,
    });
    assert.equal(results.length, portion.length);
    const sample = portion.find((entry) => report.batches[entry.batch] === undefined);
    const sheet = 'sheet-' + String(offset).padStart(5, '0') + '.jpg';
    let failed = false;
    for (const [i, entry] of portion.entries()) {
      const result = results[i];
      const item = { ...entry, ...result };
      if (result.error) {
        report.errors.push({ ...boxes[i], ...item, sheet, cell: i });
        failed = true;
      } else if (boxes[i].first) {
        report.settled.push({ ...boxes[i], ...item });
      }
      report.batches[entry.batch] = (report.batches[entry.batch] ?? 0) + 1;
      report.checks.push(item);
      report.faces++;
    }
    if (sample || failed) {
      writeFileSync(dir + '/' + sheet, jpg);
      report.samples.push({ sheet, first: portion[0].key, offset, count: portion.length });
    }
    if (report.faces % 960 < size || failed || offset === 0) {
      save();
      console.log(
        report.faces,
        '/',
        faces.length,
        report.seconds + 's',
        report.errors.length + ' errors',
      );
    }
  }
  await page.close();
}
try {
  const done = await Promise.allSettled(Array.from({ length: 3 }, () => worker()));
  for (const status of done)
    if (status.status === 'rejected') report.errors.push({ error: status.reason.message });
  if (evidenceKey(audit()) !== report.evidence)
    report.errors.push({ error: 'audit changed while rendering' });
  report.complete = report.faces === faces.length && !report.errors.length;
  console.log(report.faces, report.errors.slice(0, 6));
  assert(report.complete, 'Review ' + dir + '/results.json');
} finally {
  save();
  await browser.close();
}
