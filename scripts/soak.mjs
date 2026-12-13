import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
const dir = 'var/qa/showcase';
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({
  channel: process.env.CARDLAB_BROWSER_CHANNEL || 'chrome',
  args: ['--enable-unsafe-swiftshader'],
});
const report = { browser: browser.version(), headless: true, rounds: [], errors: [] };
const mobile = process.argv.includes('--mobile');
const reduced = process.argv.includes('--reduced');
const path =
  dir + '/soak-' + (mobile ? 'mobile' : 'desktop') + (reduced ? '-reduced' : '') + '.json';
try {
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1050 },
    hasTouch: mobile,
    isMobile: mobile,
    reducedMotion: reduced ? 'reduce' : 'no-preference',
  });
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => report.errors.push(e.message));
  const cdp = await page.context().newCDPSession(page);
  const metrics = async () => {
    const m = await cdp.send('Memory.getDOMCounters');
    const { usedSize } = await cdp.send('Runtime.getHeapUsage');
    return {
      ...m,
      heapMB: Math.round(usedSize / 1048576),
      ...(await page.evaluate(() => ({
        canvases: document.querySelectorAll('canvas').length,
        animations: document.getAnimations().length,
      }))),
    };
  };
  await page.addInitScript(() => {
    localStorage.setItem('cardlab:quality', '0');
    const dt = [];
    let time;
    const frame = (t) => {
      if (time) dt.push(t - time);
      time = t;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    window.snapshot = () => {
      const arr = dt.splice(0).sort((a, b) => a - b);
      return {
        frames: arr.length,
        p95: +(arr[Math.floor(arr.length * 0.95)] ?? 0).toFixed(2),
        over100: arr.filter((x) => x > 100).length,
        max: Math.round(arr.at(-1) ?? 0),
      };
    };
  });
  const start = Date.now();
  await page.goto(process.env.CARDLAB_URL || 'http://127.0.0.1:5289');
  const grab = page.locator('.grab-zone');
  await grab.waitFor();
  report.sealedMs = Date.now() - start;
  const button = (name) => page.getByRole('button', { name, exact: true });
  const roundCount = Number(process.env.CARDLAB_ROUNDS || 3);
  for (let round = 1; round <= roundCount; round++) {
    const record = { round };
    report.rounds.push(record);
    await page.evaluate(() => window.snapshot());
    for (let n = 0; n < 20; n++) {
      await grab.press('Enter');
      await page
        .locator('.fan-card .holo-card[aria-disabled=false]')
        .first()
        .waitFor()
        .catch(async (e) => {
          await page.screenshot({ path: path + '.png' });
          console.log(
            await page
              .locator('.fan-card')
              .evaluateAll((bs) =>
                bs.map((b) => [
                  b.style.cssText,
                  b.firstElementChild.style.cssText,
                  b.getBoundingClientRect().toJSON(),
                ]),
              ),
          );
          throw e;
        });
      if (!n && !report.firstDealMs) report.firstDealMs = Date.now() - start;
      const hidden = page.getByRole('button', { name: /^翻开第/ });
      for (let i = 0; i < 4 && (await hidden.count()); i++) {
        await hidden.first().press('Enter');
        await page.waitForTimeout(100);
      }
      await button('再开一包').click();
      await grab.waitFor();
      if (n % 5 === 4) console.log(round, n + 1);
    }
    record.packs = await page.evaluate(() => window.snapshot());
    await button('收藏室').click();
    await page.locator('.room [data-entry]').first().click();
    await button('关闭检视').waitFor();
    for (let i = 1; i < 30; i++) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(160);
    }
    record.inspect = await page.evaluate(() => window.snapshot());
    await button('关闭检视').click();
    await button('返回开包').click();
    await grab.waitFor();
    await cdp.send('HeapProfiler.collectGarbage');
    record.rest = await metrics();
    console.log(record);
    writeFileSync(path, JSON.stringify(report, null, 2));
  }
} finally {
  writeFileSync(path, JSON.stringify(report, null, 2));
  await browser.close();
}
