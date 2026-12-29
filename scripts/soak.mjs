import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
const dir = 'var/qa/showcase';
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({
  channel: process.env.CARDLAB_BROWSER_CHANNEL || 'chrome',
  args: ['--enable-unsafe-swiftshader'],
});
const mobile = process.argv.includes('--mobile');
const reduced = process.argv.includes('--reduced');
const budget = mobile ? 33.3 : 20;
const report = {
  browser: browser.version(),
  headless: true,
  mobile,
  reduced,
  quality: 'auto',
  budget,
  rounds: [],
  errors: [],
};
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
    if (window.top !== window || !/^https?:$/.test(location.protocol)) return;
    localStorage.setItem('cardlab:quality', '0');
    const dt = [];
    const longFrames = [];
    let time;
    const frame = (t) => {
      if (time) {
        const ms = t - time;
        dt.push(ms);
        if (ms > 100) {
          const stage = document.querySelector('.experience');
          const phase = document.querySelector('dialog.detail[open]')
            ? 'inspection'
            : document.querySelector('.room[open]')
              ? 'shelf'
              : stage?.getAttribute('data-storm') ||
                (stage?.classList.contains('releasing')
                  ? 'releasing'
                  : stage?.classList.contains('opened')
                    ? 'spread'
                    : stage?.querySelector('.under-tension')
                      ? 'tearing'
                      : 'sealed');
          longFrames.push({ atMs: Math.round(t), frameMs: Math.round(ms), phase });
        }
      }
      time = t;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    window.snapshot = () => {
      const arr = dt.splice(0).sort((a, b) => a - b);
      return {
        frames: arr.length,
        longFrames: longFrames.splice(0),
        p95: +(arr[Math.ceil(arr.length * 0.95) - 1] ?? 0).toFixed(2),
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
  if (!Number.isInteger(roundCount) || roundCount < 1) throw Error('Invalid CARDLAB_ROUNDS');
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
      // Stable slot identities even when the previous flip is still crossing its edge.
      for (const card of await hidden.elementHandles()) {
        await card.press('Enter');
        await page.waitForTimeout(100);
      }
      await button('再开一包').click();
      await grab.waitFor();
      if (n % 5 === 4) console.log(round, n + 1);
    }
    record.packs = await page.evaluate(() => window.snapshot());
    await button('收藏室').click();
    const cards = page.locator('.room .card-grid .tile');
    await cards.first().waitFor();
    const total = await cards.count();
    const focus = await cards.evaluateAll(async (nodes) => {
      let maxLive = 0;
      const delays = [];
      for (const node of nodes) {
        const started = performance.now();
        const bounds = node.getBoundingClientRect();
        node.dispatchEvent(
          new PointerEvent('pointermove', {
            pointerType: 'mouse',
            isPrimary: true,
            bubbles: true,
            clientX: bounds.x + bounds.width * 0.6,
            clientY: bounds.y + bounds.height * 0.35,
          }),
        );
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        delays.push(performance.now() - started);
        maxLive = Math.max(maxLive, document.querySelectorAll('.tile[data-live=true]').length);
      }
      return {
        maxLive,
        frames: delays.length,
        twoFramesP95: delays.sort((a, b) => a - b)[Math.ceil(delays.length * 0.95) - 1],
      };
    });
    record.shelf = { ...focus, count: total };
    if (total !== 24 || focus.maxLive !== 1) throw Error('Gallery focus count');
    await page.locator('.room [data-entry]').first().click();
    await button('关闭检视').waitFor();
    if (await page.locator('.room .tile[data-live=true]').count())
      throw Error('Gallery still active');
    await page.evaluate(() => window.snapshot());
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
  report.overBudget = report.rounds.some(
    (r) => r.packs.p95 > budget || r.inspect.p95 > budget || r.shelf.twoFramesP95 > 100,
  );
  if (report.errors.length || (report.overBudget && process.argv.includes('--strict')))
    throw Error('See ' + path + ' for runtime errors or missed frame budgets');
} finally {
  writeFileSync(path, JSON.stringify(report, null, 2));
  await browser.close();
}
