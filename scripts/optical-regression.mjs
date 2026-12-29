// Local Vite proof only. Never output source art or screenshots into the public build.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { evidenceKey } from './art-batches.mjs';

const root = process.env.CARDLAB_URL || 'http://127.0.0.1:5281';
const dir = 'var/qa/optical-regression';
const ids = [
  'base-refractor:16',
  'base-refractor-negative:16',
  'base-refractor-gold:16',
  'base-refractor-gold-wave:16',
  'base-refractor:7',
  'base-refractor-negative:7',
  'base-refractor-gold:251',
  'base-refractor-gold-wave:251',
];
const pilot = JSON.parse(readFileSync('scripts/art-pilot.json', 'utf8'));
for (const id of ids)
  assert(
    pilot.some((p) => p.id === id),
    id + ' is missing from the pilot',
  );
assert(
  ['localhost', '127.0.0.1', '[::1]'].includes(new URL(root).hostname),
  'Use a local CardLab dev server',
);
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({
  ...(process.env.CARDLAB_BROWSER_CHANNEL !== 'chromium' && {
    channel: process.env.CARDLAB_BROWSER_CHANNEL || 'chrome',
  }),
  args: ['--enable-unsafe-swiftshader'],
});
const report = {
  evidence: evidenceKey(JSON.parse(readFileSync('var/cardlab/audit/current.json', 'utf8'))),
  browser: browser.version(),
  version: 1,
  device: { width: 1280, height: 900, pixelRatio: 1, quality: 3 },
  comparison: '246x320 px interior. changed is the fraction with max absolute RGB delta > 8/255.',
  ids,
  errors: [],
  pairs: [],
  angles: [],
  activation: [],
  remount: [],
  passed: false,
};
try {
  const page = await browser.newPage({
    viewport: { width: report.device.width, height: report.device.height },
    deviceScaleFactor: report.device.pixelRatio,
    reducedMotion: 'no-preference',
  });
  page.on('pageerror', (err) => report.errors.push(err.message));
  await page.addInitScript(
    (level) => localStorage.setItem('cardlab:quality', String(level)),
    report.device.quality,
  );
  // Mount the same compiled component as the proof page, including the gallery plug-in.
  // Resolve the Svelte runtime from this Vite session to avoid two hydration contexts.
  const [runtime] = await Promise.all([
    page.waitForRequest((req) => new URL(req.url()).pathname.endsWith('/deps/svelte.js')),
    page.goto(new URL('/proof/', root).href),
  ]);
  const svelte = runtime.url();
  await page.waitForLoadState('networkidle');
  await page.evaluate(
    async ({ ids, svelte }) => {
      const { mount, unmount } = await import(svelte);
      const { default: Card } = await import('/src/lib/experience/HoloCard.svelte');
      const { default: Probe } = await import('/src/routes/proof/FocusProbe.svelte');
      const { checklist } = await import('/src/lib/cards/manifest.ts');
      const { catalogProof } = await import('/src/lib/nba-catalog.ts');
      const entries = new Map(Array.from(checklist(), (c) => [c.id, c]));
      const list = ids.map((id) => {
        const row = catalogProof(entries.get(id));
        if (!row.frontUrl || row.imageKind !== 'parallel')
          throw Error(
            id + ' requires the matching local parallel source. Check the gallery manifest.',
          );
        return row;
      });
      const board = document.createElement('section');
      board.id = 'optical-grid';
      board.style.cssText =
        'position:fixed;inset:0 auto auto 0;background:#242932;display:grid;grid-template-columns:repeat(4,300px);gap:8px;padding:10px;z-index:9999';
      document.body.append(board);
      const cells = list.map((card) => {
        const target = document.createElement('div');
        target.style.cssText =
          'display:grid;place-items:center;width:300px;height:410px;container-type:size';
        board.append(target);
        return { target, card };
      });
      async function render(mode, i) {
        const cell = cells[i];
        if (cell.instance) await unmount(cell.instance);
        cell.instance = mount(mode === 'preview' ? Probe : Card, {
          target: cell.target,
          props: {
            card: cell.card,
            preview: mode === 'preview' || mode === 'focus',
            foilEnabled: mode !== 'off',
            focusPoint: mode === 'focus' ? { x: 0, y: 0 } : undefined,
          },
        });
        const node = cell.target.querySelector('.holo-card');
        if (mode === 'on' || mode === 'off') node.style.width = '260px';
        await Promise.all([...node.querySelectorAll('img')].map((img) => img.decode()));
        // CSS masks are independent of HTMLImageElement.decode() for the
        // face. Sample a complete print on both sides of the focus change.
        const start = performance.now();
        while (node.dataset.ink === 'pending' && performance.now() - start < 10000)
          await new Promise((resolve) => requestAnimationFrame(resolve));
        if (cell.card.inkMaskUrl && node.dataset.ink !== 'ready')
          throw Error('Unregistered print ' + cell.card.id);
      }
      window.cardProof = {
        async show(mode) {
          await Promise.all(cells.map((_, i) => render(mode, i)));
          await document.fonts.ready;
        },
        async focus(i) {
          // CollectionRoom updates a prop on a mounted tile. Capture that
          // first active frame independently from the slower cold remount.
          if (i > 0) cells[i - 1].instance.setFocus(false);
          cells[i].instance.setFocus(true);
        },
        async remount(i) {
          if (!i) cells.at(-1).instance.setFocus(false);
          if (i > 0) await render('preview', i - 1);
          await render('focus', i);
        },
        tilt(yaw) {
          for (const { target } of cells) {
            const el = target.querySelector('.holo-card'),
              box = el.getBoundingClientRect();
            el.dispatchEvent(
              new PointerEvent(yaw ? 'pointermove' : 'pointerleave', {
                isPrimary: true,
                pointerType: 'mouse',
                bubbles: true,
                clientX: box.x + box.width * (0.5 + yaw / 34),
                clientY: box.y + box.height * 0.5,
              }),
            );
          }
        },
      };
    },
    { ids, svelte },
  );
  const board = page.locator('#optical-grid');
  const cells = board.locator(':scope > div');
  async function frame(name, count) {
    assert.equal(
      await page.locator('vite-error-overlay').count(),
      0,
      'Build error obstructs the proof',
    );
    await page.waitForFunction(
      (n) => document.querySelectorAll('#optical-grid .optics.ready').length === n,
      count,
      { timeout: 8000 },
    );
    await page.waitForTimeout(380);
    return board.screenshot({ path: dir + '/' + name + '.png' });
  }
  // Compare only corresponding card pixels, skipping the margins and the status badge.
  async function pixels(a, b, index, other = index) {
    return page.evaluate(
      async ([first, second, i, j]) => {
        const crop = async (data, k) => {
          const img = await createImageBitmap(
            await (await fetch('data:image/png;base64,' + data)).blob(),
          );
          const canvas = document.createElement('canvas');
          canvas.width = 246;
          canvas.height = 320;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(
            img,
            10 + (k % 4) * 308 + 27,
            10 + Math.floor(k / 4) * 418 + 45,
            246,
            320,
            0,
            0,
            246,
            320,
          );
          img.close();
          return ctx.getImageData(0, 0, 246, 320).data;
        };
        const [x, y] = await Promise.all([crop(first, i), crop(second, j)]);
        const histogram = new Uint32Array(256);
        let sum = 0,
          changed = 0,
          max = 0;
        const n = x.length / 4;
        for (let p = 0; p < x.length; p += 4) {
          const red = Math.abs(x[p] - y[p]),
            green = Math.abs(x[p + 1] - y[p + 1]),
            blue = Math.abs(x[p + 2] - y[p + 2]);
          const diff = Math.max(red, green, blue);
          sum += red + green + blue;
          max = Math.max(max, diff);
          histogram[diff]++;
          if (diff > 8) changed++;
        }
        let p95 = 0,
          c = 0;
        while (c + histogram[p95] < n * 0.95) c += histogram[p95++];
        return { mean: sum / (n * 3), changed: changed / n, p95, max };
      },
      [a.toString('base64'), b.toString('base64'), index, other],
    );
  }
  await page.evaluate(() => window.cardProof.show('preview'));
  const idle = await frame('static', 0);
  assert.equal(await board.locator('canvas,button,[tabindex]').count(), 0);
  for (let i = 0; i < ids.length; i++) {
    await page.evaluate((i) => window.cardProof.focus(i), i);
    await cells.nth(i).locator('.optics.ready').waitFor({ state: 'attached', timeout: 8000 });
    assert.equal(await board.locator('canvas').count(), 1);
    const active = await board.screenshot();
    report.activation.push(await pixels(idle, active, i));
  }
  for (let i = 0; i < ids.length; i++) {
    await page.evaluate((i) => window.cardProof.remount(i), i);
    await cells.nth(i).locator('.optics.ready').waitFor({ state: 'attached', timeout: 8000 });
    await page.waitForTimeout(380);
    assert.equal(await board.locator('canvas').count(), 1);
    report.remount.push(await pixels(idle, await board.screenshot(), i));
  }
  await page.evaluate(() => window.cardProof.show('off'));
  const flat = await frame('unlit', 0);
  await page.evaluate(() => window.cardProof.tilt(-15));
  const unlitLeft = await frame('unlit-left', 0);
  await page.evaluate(() => window.cardProof.show('on'));
  const normal = await frame('front', 8);
  for (let i = 0; i < ids.length; i += 2) {
    report.pairs.push({
      ids: ids.slice(i, i + 2),
      static: await pixels(idle, idle, i, i + 1),
      unlit: await pixels(flat, flat, i, i + 1),
      front: await pixels(normal, normal, i, i + 1),
    });
  }
  const shots = [];
  for (const [degrees, name] of [
    [-15, 'left'],
    [15, 'right'],
    [0, 'return'],
  ]) {
    await page.evaluate((yaw) => window.cardProof.tilt(yaw), degrees);
    shots.push(await frame(name, 8));
    const angles = await board
      .locator('.holo-card')
      .evaluateAll((cards) => cards.map((c) => Number(c.style.getPropertyValue('--input-yaw'))));
    assert(
      angles.every((angle) => Math.abs(angle - degrees) < 0.1),
      'Angle drift: ' + angles.join(', '),
    );
  }
  for (let i = 0; i < ids.length; i++)
    report.angles.push({
      id: ids[i],
      lighting: await pixels(shots[0], unlitLeft, i),
      tilt: await pixels(shots[0], shots[1], i),
      rest: await pixels(normal, shots[2], i),
    });
  // These checks catch identical renders and first-frame jumps. They cannot certify authenticity.
  for (const result of report.pairs) {
    for (const mode of ['static', 'unlit', 'front'])
      assert(
        result[mode].changed > 0.035,
        'Indistinguishable ' + mode + ' ' + result.ids.join(' / '),
      );
  }
  for (const value of report.activation)
    assert(value.p95 <= 2 && value.mean < 0.5, 'Unexpected activation flash');
  for (const value of report.remount)
    assert(value.p95 <= 2 && value.mean < 0.5, 'Remounted print changed');
  for (const value of report.angles) {
    assert(value.tilt.changed > 0.025, 'Tilt missing on ' + value.id);
    assert(value.lighting.changed > 0.01, 'Missing reflection on ' + value.id);
    assert(value.rest.p95 <= 2 && value.rest.mean < 0.5, 'Return drift on ' + value.id);
  }
  assert.deepEqual(report.errors, []);
  report.passed = true;
  console.log(
    'Passed: 8 cards, 4 unlabelled comparisons, neutral activation, ±15 degrees, return to rest.',
  );
} finally {
  writeFileSync(dir + '/report.json', JSON.stringify(report, null, 2));
  await browser.close();
}
