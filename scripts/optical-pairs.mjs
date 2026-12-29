// A local diagnostic only: run Chrome against the development server, without writes to the catalogue.
import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { examine, evidenceKey } from './art-batches.mjs';

const dir = 'var/qa/pair-proof';
const root = new URL(process.env.CARDLAB_URL || 'http://127.0.0.1:5281');
assert(['127.0.0.1', 'localhost', '[::1]'].includes(root.hostname));
const { rows, renderer } = JSON.parse(readFileSync('var/cardlab/audit/current.json', 'utf8'));
const { pairs } = examine(rows);
assert(pairs.length, 'No comparable parallel pairs in the local gallery');
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({ channel: process.env.CARDLAB_BROWSER_CHANNEL || 'chrome' });
const report = {
  evidence: evidenceKey({ rows, renderer }),
  renderer,
  browser: browser.version(),
  issues: [],
  errors: [],
  comparisons: [],
  complete: false,
};
const save = () => writeFileSync(dir + '/results.json', JSON.stringify(report, null, 2));
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 960 },
    reducedMotion: 'reduce',
  });
  page.on('pageerror', (e) => report.errors.push(e.message));
  const runtime = page.waitForRequest((r) => new URL(r.url()).pathname.endsWith('/deps/svelte.js'));
  await page.goto(new URL('/proof/', root).href);
  const svelte = (await runtime).url();
  await page.waitForLoadState('networkidle');
  await page.evaluate(async (runtime) => {
    const { mount, unmount } = await import(runtime);
    const { default: Card } = await import('/src/lib/experience/HoloCard.svelte');
    const { checklist } = await import('/src/lib/cards/manifest.ts');
    const { catalogProof } = await import('/src/lib/nba-catalog.ts');
    const catalogue = new Map(Array.from(checklist(), (e) => [e.id, e]));
    const board = document.createElement('section');
    board.style.cssText =
      'position:fixed;left:0;top:0;background:#18222d;z-index:99999;display:grid;grid-template-columns:repeat(8, 160px);width:1280px;height:960px;pointer-events:none;';
    board.id = 'pair-proof';
    document.body.append(board);
    let instances = [];
    window.showPairs = async (keys) => {
      await Promise.all(instances.map((v) => unmount(v)));
      board.replaceChildren();
      instances = keys.map((k) => {
        const target = document.createElement('div');
        target.style.cssText =
          'width:160px;height:240px;container-type:size;display:grid;place-items:center';
        board.append(target);
        const card = catalogProof(catalogue.get(k.split('/')[0]));
        if (card.imageKind !== 'parallel') throw Error('Stale audit ' + k);
        return mount(Card, { target, props: { preview: true, card, foilEnabled: false } });
      });
      const images = [...board.querySelectorAll('img')];
      await Promise.all(images.map((img) => img.decode()));
      const start = performance.now();
      while (board.querySelector('[data-ink="pending"]') && performance.now() - start < 10000)
        await new Promise((resolve) => requestAnimationFrame(resolve));
      if (board.querySelector('[data-ink]:not([data-ink="ready"])'))
        throw Error('Missing or late ink mask');
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const cards = [...board.querySelectorAll('.holo-card')];
      if (cards.length !== keys.length || images.length !== keys.length)
        throw Error('Wrong number of rendered faces');
      return cards.map((el) => {
        const r = el.getBoundingClientRect();
        return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
      });
    };
  }, svelte);
  for (let start = 0; start < pairs.length; start += 16) {
    const portion = pairs.slice(start, start + 16);
    const boxes = await page.evaluate(
      (keys) => window.showPairs(keys),
      portion.flatMap((p) => [p.peer, p.key]),
    );
    const sheet = 'sheet-' + String(start / 16 + 1).padStart(2, '0') + '.png';
    const png = await page.locator('#pair-proof').screenshot({ path: dir + '/' + sheet });
    const diffs = await page.evaluate(
      async ({ image, boxes }) => {
        const bitmap = await createImageBitmap(
          await (await fetch('data:image/png;base64,' + image)).blob(),
        );
        const cv = document.createElement('canvas');
        cv.width = bitmap.width;
        cv.height = bitmap.height;
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        const diffs = [];
        for (let i = 0; i < boxes.length; i += 2) {
          const [x, y, w, h] = boxes[i],
            [xx, yy, ww, hh] = boxes[i + 1];
          if (w !== ww || h !== hh || w < 80 || h < 80 || xx - x !== 160 || yy !== y)
            throw Error('Card bounds differ');
          const a = ctx.getImageData(x + 3, y + 3, w - 6, h - 6).data,
            b = ctx.getImageData(xx + 3, yy + 3, ww - 6, hh - 6).data;
          let count = 0;
          for (let j = 0; j < a.length; j += 4)
            if (
              Math.max(
                Math.abs(a[j] - b[j]),
                Math.abs(a[j + 1] - b[j + 1]),
                Math.abs(a[j + 2] - b[j + 2]),
              ) > 8
            )
              count++;
          diffs.push((count * 4) / a.length);
        }
        return diffs;
      },
      { image: png.toString('base64'), boxes },
    );
    for (const [i, pair] of portion.entries()) {
      const item = { ...pair, sheet, position: i + 1, changed: diffs[i] };
      report.comparisons.push(item);
      if (diffs[i] < 0.035 || !pair.distinct) report.issues.push(item);
    }
    save();
    console.log(sheet, report.comparisons.length, '/', pairs.length);
  }
  report.complete = true;
  assert.equal(report.errors.length + report.issues.length, 0, 'Check the flagged optical pairs');
} finally {
  save();
  await browser.close();
}
