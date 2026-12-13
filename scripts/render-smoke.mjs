import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { writeFileSync, mkdirSync } from 'node:fs';
const browser = await chromium.launch({
  channel: process.env.CARDLAB_BROWSER_CHANNEL || 'chrome',
  args: ['--enable-unsafe-swiftshader'],
});
const errors = [],
  report = {};
try {
  const page = await browser.newPage({ viewport: { width: 1220, height: 790 } });
  page.setDefaultTimeout(7500);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const create = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      const gl = create.call(this, type, ...args);
      if (type === 'webgl2' && gl) window.activeRenderer = gl;
      return gl;
    };
    localStorage.setItem('cardlab:quality', '3');
  });
  await page.goto((process.env.CARDLAB_URL || 'http://127.0.0.1:5289') + '/proof/');
  const count = async (n) =>
    page.waitForFunction(
      (expected) => document.querySelectorAll('.optics.ready').length === expected,
      n,
    );
  await count(4);
  report.browser = browser.version();
  report.device = await page.evaluate(() => {
    const gl = window.activeRenderer;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });
  report.quality = [];
  for (const n of [1, 2, 3, 4]) {
    await page.getByLabel('画质', { exact: true }).selectOption({ index: n });
    await count(n === 1 ? 0 : 4);
    if (n !== 1)
      await page.waitForFunction(
        (w) => document.querySelector('canvas')?.width === w,
        [0, 0, 256, 384, 576][n],
      );
    const k = await page
      .locator('canvas')
      .evaluateAll((cs) => cs.reduce((bytes, c) => bytes + c.width * c.height * 4, 0));
    report.quality.push({ n, canvasRGBABytes: k });
  }
  await page.evaluate(() => {
    window.ext = window.activeRenderer.getExtension('WEBGL_lose_context');
    window.ext.loseContext();
  });
  await count(0);
  assert.equal(await page.locator('.card-front img.card-image').count(), 4);
  await page.waitForTimeout(300);
  await page.evaluate(() => window.ext.restoreContext());
  await count(4);
  report.lossRestored = true;
  await page.getByRole('button', { name: '关闭反光' }).click();
  await count(0);
  report.disabled = true;
  assert.deepEqual(errors, []);
  mkdirSync('var/qa/showcase', { recursive: true });
  writeFileSync('var/qa/showcase/graphics.json', JSON.stringify(report, null, 2));
  console.log(report);
} finally {
  await browser.close();
}
