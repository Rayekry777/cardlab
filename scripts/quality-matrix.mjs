// Chrome-only, local smoke test of card quality levels and real WebGL context loss.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
const base = new URL(process.env.CARDLAB_URL || 'http://127.0.0.1:5281');
assert(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname));
const folder = 'var/qa/quality';
mkdirSync(folder, { recursive: true });
const browser = await chromium.launch({
  channel: process.env.CARDLAB_BROWSER_CHANNEL || 'chrome',
  args: ['--enable-unsafe-swiftshader'],
});
const report = { browser: browser.version(), cases: [], errors: [], complete: false };
try {
  for (const [name, width, height, dpr, block] of [
    ['desktop', 1440, 1050, 1, false],
    ['phone', 390, 844, 3, false],
    ['static', 1440, 1050, 1, true],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      isMobile: name === 'phone',
      hasTouch: name === 'phone',
      deviceScaleFactor: dpr,
      reducedMotion: 'no-preference',
    });
    page.on('pageerror', (err) => report.errors.push(err.message));
    const sample = { name, width, height, dpr, levels: [] };
    report.cases.push(sample);
    await page.addInitScript((disabled) => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (disabled && type === 'webgl2') return null;
        const context = original.call(this, type, ...args);
        if (type === 'webgl2' && context) window.proofGL = context;
        return context;
      };
    }, block);
    await page.goto(new URL('/proof/', base).href);
    await page.getByRole('button', { name: '右倾', exact: true }).click();
    const live = async (expected) =>
      page.waitForFunction(
        (n) => document.querySelectorAll('.proof .optics.ready').length === n,
        expected,
        { timeout: 10000 },
      );
    const check = async () => {
      const images = await page
        .locator('.proof .card-front .card-image')
        .evaluateAll(async (nodes) => {
          await Promise.all(nodes.map((img) => img.decode()));
          return nodes.map((img) => [
            img.naturalWidth,
            img.naturalHeight,
            img.getBoundingClientRect().width,
          ]);
        });
      assert.equal(images.length, 4);
      assert(images.every((values) => values.every((x) => x > 0)));
      return images;
    };
    for (const level of [0, 1, 2, 3, 4]) {
      await page.locator('.proof select').selectOption(String(level));
      await page.waitForFunction(
        (value) => localStorage.getItem('cardlab:quality') === String(value),
        level,
      );
      await live(block || level === 1 ? 0 : 4);
      const images = await check();
      sample.levels.push({
        level,
        images,
        active: await page.locator('.proof .optics.ready').count(),
      });
    }
    if (!block) {
      await page.evaluate(() => {
        window.proofLoss = window.proofGL?.getExtension('WEBGL_lose_context');
        if (!window.proofLoss) throw Error('Context loss extension unavailable');
        window.proofLoss.loseContext();
      });
      await live(0);
      await check();
      sample.fallback = true;
      await page.evaluate(() => window.proofLoss.restoreContext());
      await live(4);
      await check();
      sample.restored = true;
      await page.context().setOffline(true);
      await page.getByRole('button', { name: '左倾', exact: true }).click();
      await live(4);
      await check();
      await page.context().setOffline(false);
      sample.warmOffline = true;
    }
    await page.screenshot({ path: folder + '/' + name + '.png' });
    await page.close();
    console.log(name, 'passed');
  }
  assert.deepEqual(report.errors, []);
  report.complete = true;
} catch (error) {
  report.errors.push(String(error));
  throw error;
} finally {
  writeFileSync(folder + '/report.json', JSON.stringify(report, null, 2));
  await browser.close();
}
