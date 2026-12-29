// One real private issue in an isolated context per run, never the user's studio.
// Use --baseline on the old stage for visual comparison. Only --strict enforces
// frame budgets: CDP headless timings vary with software rendering and load.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { stormPack } from '../tests/e2e/storm-fixture.mjs';

const base = new URL(process.env.CARDLAB_URL || 'http://127.0.0.1:5281');
assert(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), 'Use a local CardLab server');
const channel =
  process.env.CARDLAB_BROWSER_CHANNEL ||
  process.env.CARDLAB_CHANNEL ||
  process.env.CHANNEL ||
  'chrome';
const baseline = process.argv.includes('--baseline');
const strict = process.argv.includes('--strict');
// Without the video encoder even slow software compositors can capture a
// second still during the stable hold. Preserve the original timing trace.
const stills = process.argv.includes('--stills');
assert(!(baseline && stills));
const out = 'var/qa/storm' + (baseline ? '/baseline' : stills ? '/stills' : '');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  ...(channel === 'chromium' ? {} : { channel }),
  args: ['--enable-unsafe-swiftshader'],
});
const report = {
  baseline,
  stills,
  strict,
  browser: browser.version(),
  url: base.origin,
  headless: true,
  clips: [],
  performance: [],
  errors: [],
  complete: false,
};
const write = () => writeFileSync(out + '/summary.json', JSON.stringify(report, null, 2));
const settings = (mobile, reduced) => ({
  baseURL: base.origin,
  viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1050 },
  isMobile: mobile,
  hasTouch: mobile,
  reducedMotion: reduced ? 'reduce' : 'no-preference',
});

async function openFixture(context, legendary) {
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (error) => report.errors.push(error.message));
  const stage = await stormPack(page, { legendary });
  const card = (i) => stage.locator(`.fan-card[data-card-index="${i}"] .holo-card`);
  const grip = stage.locator('.grab-zone');
  await page.locator('.experience[data-entering=false]').waitFor();
  return { page, stage, grip, card };
}

async function dragSeal(page, grip, shot) {
  const b = await grip.boundingBox();
  const x = b.x + b.width * 0.08,
    y = b.y + b.height * 0.4;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + b.width * 0.42, y - 12, { steps: 12 });
  await page.waitForTimeout(180);
  await shot('half');
  // Above the commit threshold, below the auto-open point. This keeps the
  // short tear accent from expiring while the last pointer events are in flight.
  await page.mouse.move(x + b.width * 0.67, y - 24, { steps: 7 });
  await page.mouse.up();
}

// Fire from the exact DOM transition. Polling the locator and waiting on fonts
// can otherwise miss both the peak flash and the first frame past the edge.
async function armCuts(page, record) {
  const cdp = await page.context().newCDPSession(page);
  const labels = ['tear', 'wide-edge', 'signature-edge', 'rare-edge'];
  await page.exposeFunction('__captureStormCut', async (i) => {
    assert(Number.isInteger(i) && i >= 0 && i < labels.length);
    const file = record.name + '-' + labels[i] + '.png';
    if (i === 0) await page.waitForTimeout(42);
    const { data } = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false,
      optimizeForSpeed: true,
    });
    writeFileSync(out + '/' + file, Buffer.from(data, 'base64'));
    record.frames.push(file);
    return true;
  });
}

async function waitForCut(page, i) {
  assert(await page.evaluate((i) => window.stormCuts[i], i), 'Missing storm cut ' + i);
}

// Watch transitions instead of counting HTML elements. A single canvas can
// serve several reveals; the second one may share the first impact.
async function trace(stage, fast) {
  await stage.evaluate((el, fast) => {
    const entries = [];
    window.stormCuts = [];
    let previous = '';
    let scheduled = false;
    const observe = () => {
      const { storm, stormSlot, stormTier, impact } = el.dataset;
      const state = [storm, stormSlot, stormTier, impact].join(':');
      if (previous === state) return;
      previous = state;
      entries.push({
        atMs: Math.round(performance.now()),
        phase: storm || 'idle',
        slot: storm === 'reveal' ? Number(stormSlot) : null,
        tier: storm === 'reveal' ? Number(stormTier) : null,
        impacts: Number(impact || 0),
      });
      if (window.__captureStormCut && (storm === 'tear' || storm === 'reveal')) {
        const index = storm === 'tear' ? 0 : Number(stormSlot);
        if (Number.isInteger(index)) window.stormCuts[index] ??= window.__captureStormCut(index);
      }
      if (fast && !scheduled && storm === 'reveal' && stormSlot === '1') {
        // Trigger the real quick-turn control from the first rendered frame,
        // without waiting on UI polling or video-frame encoding in Node.
        // The e2e tests separately exercise native mouse and touch activation.
        scheduled = true;
        requestAnimationFrame(() => {
          const target = el.querySelector('button[data-quick-turn="2"]');
          if (!target || target.disabled) throw Error('No actionable quick-turn button');
          target.click();
        });
      }
    };
    new MutationObserver(observe).observe(el, {
      attributes: true,
      attributeFilter: ['data-impact', 'data-storm', 'data-storm-slot', 'data-storm-tier'],
    });
    observe();
    window.stormTrace = entries;
  }, fast);
}

async function capture(name, { mobile = false, reduced = false, fast = false } = {}) {
  const options = settings(mobile, reduced);
  const record = { name, ...options, fast, frames: [] };
  report.clips.push(record);
  const context = await browser.newContext({
    ...options,
    ...(baseline || stills ? {} : { recordVideo: { dir: out + '/raw', size: options.viewport } }),
  });
  try {
    // High-quality reference clips use a fixed tier. Unrecorded benchmarks run in auto.
    if (!baseline && !reduced)
      await context.addInitScript(() => localStorage.setItem('cardlab:quality', '3'));
    const { page, stage, card, grip } = await openFixture(context, false);
    const shot = async (label) => {
      const file = name + '-' + label + '.png';
      await page.screenshot({ path: out + '/' + file });
      record.frames.push(file);
    };
    const normal = !baseline && !fast && !reduced;
    if (normal) await armCuts(page, record);
    await trace(stage, fast);
    if (!fast) await shot('sealed');
    if (!mobile && !fast) await dragSeal(page, grip, shot);
    else await grip.press('Enter');
    if (!fast && !reduced) {
      if (baseline) {
        await page.waitForTimeout(390);
        await shot('tear');
      } else {
        await page.waitForFunction(() => window.stormTrace.some((e) => e.phase === 'tear'));
        await waitForCut(page, 0);
      }
    }
    await stage.locator('.fan-card[data-card-index="1"] .holo-card[aria-disabled=false]').waitFor();
    assert.equal(await stage.locator('.fan-card').count(), 4);
    if (!baseline) {
      for (const index of [1, 2, 3]) {
        const hidden = stage.locator(`.fan-card[data-card-index="${index}"]`);
        assert(!(await hidden.getAttribute('data-tier')), 'The tier is visible before the reveal');
      }
      assert.equal(await stage.getAttribute('data-impact'), reduced ? '0' : '1');
    }
    if (!fast) {
      await page.waitForTimeout(420);
      await shot('spread');
    }
    for (const [i, tier, title] of [
      [1, 2, 'wide'],
      [2, 3, 'signature'],
      [3, 1, 'rare'],
    ]) {
      if (!fast || i !== 2) {
        if (mobile) await card(i).tap();
        else await card(i).press('Enter');
      }
      await stage
        .locator(`.fan-card[data-card-index="${i}"] .holo-card.face-visible`)
        .waitFor({ state: 'attached' });
      if (fast && i === 1) continue;
      if (!baseline && !reduced) {
        await page.waitForFunction(
          ({ i, tier }) =>
            window.stormTrace.some((e) => e.phase === 'reveal' && e.slot === i && e.tier === tier),
          { i, tier },
        );
      }
      if (!fast || i === 2) {
        if (normal) {
          // Keep the hold referenced to the cue, independent of locator latency.
          await page.evaluate(
            async ({ slot, ms }) => {
              const start = window.stormTrace.find(
                (e) => e.phase === 'reveal' && e.slot === slot,
              ).atMs;
              const delay = start + ms - performance.now();
              if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
            },
            { slot: i, ms: i === 1 ? 420 : i === 2 ? 790 : 150 },
          );
          if (stills) assert.equal(await stage.getAttribute('data-storm-slot'), String(i));
        } else await page.waitForTimeout(baseline ? 370 : reduced ? 100 : i === 3 ? 130 : 275);
        await shot(title);
        if (normal) await waitForCut(page, i);
      }
      await page.locator('.experience[data-storm=reveal]').waitFor({ state: 'detached' });
    }
    await page.getByRole('button', { name: /本批售罄/ }).waitFor();
    await page.waitForTimeout(350);
    await shot('settled');
    if (normal) {
      const detail = page.getByRole('dialog', { name: '卡片检视', exact: true });
      const replay = page.getByRole('dialog', { name: '重看特写', exact: true });
      await stage
        .locator('.fan-card[data-card-index="1"]')
        .getByRole('button', { name: /^放大查看/ })
        .click();
      await detail.getByRole('button', { name: '重看特写', exact: true }).click();
      await replay.getByText(/模拟印号\s*1\/5/).waitFor();
      await page.waitForTimeout(260);
      await shot('replay');
      await replay.waitFor({ state: 'detached' });
      await detail.getByRole('button', { name: '关闭检视' }).click();
    }
    record.history = await page.evaluate(() => window.stormTrace);
    const wide = await card(1).evaluate((el) => el.clientWidth / el.clientHeight);
    assert(Math.abs(wide - 1.4) < 0.05, 'The horizontal front changed ratio');
    if (!baseline) {
      const seen = record.history.filter((e) => e.phase === 'reveal');
      if (reduced) {
        assert.equal(seen.length, 0);
        assert.equal(await stage.getAttribute('data-impact'), '0');
      } else {
        assert.deepEqual([...new Set(seen.map((e) => e.slot))], [1, 2, 3]);
        assert.deepEqual([...new Set(seen.map((e) => e.tier))], [2, 3, 1]);
        const first = seen.find((e) => e.slot === 1),
          second = seen.find((e) => e.slot === 2);
        record.gapMs = second.atMs - first.atMs;
        record.sharedImpact = first.impacts === second.impacts;
        assert.equal(record.gapMs < 500, fast, 'Rapid fixture did not enter the 500ms window');
        assert.equal(
          record.sharedImpact,
          fast,
          'Unexpected impact count, see frame times in summary.json',
        );
      }
    }
  } finally {
    const active = context.pages()[0];
    if (!record.history && active) {
      record.history = await active.evaluate(() => window.stormTrace).catch(() => []);
      await active
        .screenshot({ path: out + '/' + name + '-failure.png', timeout: 3000 })
        .catch(() => {});
    }
    const video = active?.video();
    await context.close();
    if (video) {
      record.video = name + '.webm';
      await video.saveAs(out + '/' + record.video);
      await video.delete();
    }
    write();
  }
  console.log(name, 'captured');
}

// A single extra shot, no video. Inspect the full projected rectangle during
// the centered hold at device scale 3, then save a compact CSS-sized preview.
async function checkPhoneFraming() {
  const context = await browser.newContext({ ...settings(true, false), deviceScaleFactor: 3 });
  try {
    const { page, stage, grip, card } = await openFixture(context, false);
    await grip.press('Enter');
    await stage.getByRole('button', { name: '跳过动画', exact: true }).press('Enter');
    await card(1).tap();
    const wide = page.locator('.experience[data-storm-slot="1"] .fan-card.hero .holo-card');
    await wide.waitFor();
    await page.waitForTimeout(500);
    const box = await wide.evaluate((node) => {
      const { left, top, right, bottom, width, height } = node.getBoundingClientRect();
      return {
        dpr: devicePixelRatio,
        viewportWidth: innerWidth,
        viewportHeight: innerHeight,
        left,
        top,
        right,
        bottom,
        width,
        height,
      };
    });
    const file = 'phone-dpr3-wide.png';
    report.composition = { ...box, file };
    await page.screenshot({ path: out + '/' + file, scale: 'css' });
    assert.equal(box.dpr, 3);
    assert(
      box.left >= 0 &&
        box.top >= 0 &&
        box.right <= box.viewportWidth &&
        box.bottom <= box.viewportHeight,
      'DPR 3 horizontal close-up extends beyond the phone viewport',
    );
    assert(
      box.width >= 0.7 * box.viewportWidth && Math.abs(box.width / box.height - 1.4) < 0.05,
      'DPR 3 horizontal close-up is too small or distorted',
    );
  } finally {
    await context.close();
    write();
  }
}

// Separate context with no recorder or screenshots. Measure only the complete
// 1/1 reveal, not the idle deal or the shorter rapid-interruption scenario.
async function measure(mobile) {
  const context = await browser.newContext(settings(mobile, false));
  try {
    const { page, stage, card, grip } = await openFixture(context, true);
    await grip.press('Enter');
    await stage.locator('.fan-card[data-card-index="3"] .holo-card[aria-disabled=false]').waitFor();
    await page.waitForTimeout(400);
    await stage.evaluate((node) => {
      window.stormFrames = new Promise((resolve, reject) => {
        const until = setTimeout(() => reject(Error('Missing or unfinished 1/1 reveal')), 9000);
        const intervals = [];
        let began, last;
        function frame(t) {
          if (node.dataset.storm === 'reveal' && node.dataset.stormTier === '4') {
            if (!began) began = t;
            if (last) intervals.push(t - last);
            last = t;
          } else if (began) {
            clearTimeout(until);
            resolve({ duration: t - began, intervals });
            return;
          }
          requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      });
    });
    if (mobile) await card(3).tap();
    else await card(3).press('Enter');
    const { duration, intervals } = await page.evaluate(() => window.stormFrames);
    assert(intervals.length > 1, 'Missing frame intervals');
    const sorted = intervals.sort((a, b) => a - b);
    const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1];
    const budget = mobile ? 33.3 : 20;
    const result = {
      device: mobile ? 'phone' : 'desktop',
      tier: 4,
      budgetMs: budget,
      durationMs: Math.round(duration),
      frameIntervals: intervals.length,
      p95Ms: +p95.toFixed(2),
      worstMs: +sorted.at(-1).toFixed(2),
      over100: intervals.filter((t) => t > 100).length,
      overBudget: p95 > budget,
    };
    report.performance.push(result);
    write();
    console.log(result);
  } finally {
    await context.close();
  }
}

try {
  await capture('desktop', {});
  await capture('phone', { mobile: true });
  if (!baseline && !stills) {
    await capture('desktop-fast', { fast: true });
    await capture('phone-fast', { mobile: true, fast: true });
    await capture('phone-reduced', { mobile: true, reduced: true });
    await checkPhoneFraming();
    await measure(false);
    await measure(true);
  }
  assert.deepEqual(report.errors, []);
  report.complete = true;
  report.overBudget = report.performance.some((item) => item.overBudget);
  if (strict && report.overBudget) throw Error('Long reveal missed its frame budget');
} catch (error) {
  report.errors.push(String(error));
  throw error;
} finally {
  write();
  await browser.close();
  console.log(out + '/summary.json');
}
