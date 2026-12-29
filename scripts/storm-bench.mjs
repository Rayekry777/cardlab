// Run against a production preview. This bench never records video or takes screenshots.
// node scripts/storm-bench.mjs [--desktop | --mobile] [--rounds 10] [--strict]
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { stormPack } from '../tests/e2e/storm-fixture.mjs';

const { values } = parseArgs({
  options: {
    mobile: { type: 'boolean' },
    desktop: { type: 'boolean' },
    strict: { type: 'boolean' },
    rounds: { type: 'string', default: process.env.CARDLAB_ROUNDS || '10' },
  },
});
const rounds = Number(values.rounds);
assert(Number.isSafeInteger(rounds) && rounds > 0, 'Expected a positive integer for --rounds');
assert(!(values.desktop && values.mobile), 'Omit device options to run both devices');
const base = new URL(process.env.CARDLAB_URL || 'http://127.0.0.1:5289');
assert(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), 'Use a local preview server');
const channel =
  process.env.CARDLAB_BROWSER_CHANNEL ||
  process.env.CARDLAB_CHANNEL ||
  process.env.CHANNEL ||
  'chrome';
const out = 'var/qa/storm';
mkdirSync(out, { recursive: true });
const shots = [
  { name: 'signature', slot: 2, tier: 3, durationMs: 1800 },
  { name: 'legendary', slot: 3, tier: 4, durationMs: 2500 },
];

const round = (n) => Number(n.toFixed(2));
function stats(intervals, budgetMs) {
  const sorted = [...intervals].sort((a, b) => a - b);
  assert(sorted.length > 0, 'No frame intervals');
  const percentile = (p) => round(sorted[Math.ceil(p * sorted.length) - 1]);
  return {
    frameIntervals: sorted.length,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
    maxMs: round(sorted.at(-1)),
    over50: sorted.filter((t) => t > 50).length,
    over100: sorted.filter((t) => t > 100).length,
    overBudget: percentile(0.95) > budgetMs,
  };
}

// Observe the actual cue edges. An interrupted or missing cue must fail rather
// than letting idle frames, setup time or the next card dilute its P95.
async function watch(stage) {
  await stage.evaluate((el) => {
    window.shotSample = new Promise((resolve) => {
      const intervals = [];
      let start, first, previous, frame, slot, tier, impact;
      function sample(t) {
        if (previous !== undefined) intervals.push(t - previous);
        else first = t;
        previous = t;
        frame = requestAnimationFrame(sample);
      }
      function finish(error) {
        const end = performance.now();
        clearTimeout(timeout);
        observer.disconnect();
        cancelAnimationFrame(frame);
        resolve({
          error,
          slot,
          tier,
          impact,
          intervals,
          durationMs: end - start,
          firstFrameDelayMs: first - start,
          tailMs: end - previous,
        });
      }
      const observer = new MutationObserver(() => {
        const d = el.dataset;
        if (start === undefined) {
          if (d.storm !== 'reveal') return;
          start = performance.now();
          slot = Number(d.stormSlot);
          tier = Number(d.stormTier);
          impact = Number(d.impact);
          frame = requestAnimationFrame(sample);
        } else if (d.storm !== 'reveal') {
          finish(null);
        } else if (slot !== Number(d.stormSlot) || tier !== Number(d.stormTier)) {
          finish('Unexpected change of focus during a full reveal');
        }
      });
      const timeout = setTimeout(() => finish('Timed out measuring a full reveal'), 15000);
      observer.observe(el, {
        attributes: true,
        attributeFilter: ['data-storm', 'data-storm-slot', 'data-storm-tier'],
      });
    });
  });
}

async function playRound(browser, report, index) {
  const mobile = report.device === 'mobile';
  const context = await browser.newContext({
    baseURL: base.origin,
    viewport: report.viewport,
    hasTouch: mobile,
    isMobile: mobile,
    reducedMotion: 'no-preference',
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => report.errors.push(e.message));
    const stage = await stormPack(page, { legendary: true });
    await stage.locator('.grab-zone').press('Enter');
    const target = (slot) =>
      stage.locator(`.fan-card[data-card-index="${slot}"] .holo-card[aria-disabled=false]`);
    await target(2).waitFor();
    for (const shot of shots) {
      await page.waitForTimeout(400);
      const before = Number(await stage.getAttribute('data-impact'));
      await watch(stage);
      if (mobile) await target(shot.slot).tap();
      else await target(shot.slot).press('Enter');
      const result = await page.evaluate(() => window.shotSample);
      assert(!result.error, result.error || 'Failed to measure reveal');
      assert.equal(result.slot, shot.slot);
      assert.equal(result.tier, shot.tier);
      assert.equal(result.impact, before + 1, 'Full reveal must have its own impact');
      assert(result.durationMs >= shot.durationMs - 50, 'Premature end of ' + shot.name);
      assert(result.intervals.length >= 2, 'Insufficient samples for ' + shot.name);
      report.samples.push({
        round: index,
        name: shot.name,
        tier: shot.tier,
        slot: shot.slot,
        durationMs: round(result.durationMs),
        firstFrameDelayMs: round(result.firstFrameDelayMs),
        tailMs: round(result.tailMs),
        ...stats(result.intervals, report.budgetMs),
        intervalsMs: result.intervals.map(round),
      });
    }
  } finally {
    await context.close();
  }
}

function summarize(report) {
  const summary = {};
  for (const shot of shots) {
    const rows = report.samples.filter((row) => row.name === shot.name);
    if (!rows.length) continue;
    const frames = rows.flatMap((row) => row.intervalsMs);
    summary[shot.name] = {
      completed: rows.length,
      ...stats(frames, report.budgetMs),
      worstRoundP95Ms: Math.max(...rows.map((row) => row.p95Ms)),
      roundsOverBudget: rows.filter((row) => row.overBudget).length,
      maxFirstFrameDelayMs: Math.max(...rows.map((row) => row.firstFrameDelayMs)),
      maxTailMs: Math.max(...rows.map((row) => row.tailMs)),
    };
  }
  return summary;
}

async function run(browser, mobile) {
  const device = mobile ? 'mobile' : 'desktop';
  const file = out + '/bench-' + device + '.json';
  const report = {
    device,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1050 },
    requestedRounds: rounds,
    budgetMs: mobile ? 33.3 : 20,
    baseURL: base.origin,
    browser: browser.version(),
    channel,
    headless: true,
    quality: 'auto',
    samples: [],
    errors: [],
    complete: false,
  };
  const save = () => {
    report.summary = summarize(report);
    report.overBudget = Object.values(report.summary).some((row) => row.overBudget);
    writeFileSync(file, JSON.stringify(report, null, 2));
  };
  try {
    for (let i = 1; i <= rounds; i++) {
      await playRound(browser, report, i);
      save();
      console.log(
        device,
        i + '/' + rounds,
        report.samples
          .slice(-shots.length)
          .map((row) => row.name + ' P95 ' + row.p95Ms + ' ms, >100 ms ' + row.over100)
          .join(' | '),
      );
      assert.equal(report.errors.length, 0, 'Browser errors in ' + file);
    }
    report.complete = report.samples.length === rounds * shots.length;
    assert(report.complete, 'Missing samples');
    return report.overBudget;
  } catch (error) {
    report.errors.push(String(error));
    throw error;
  } finally {
    save();
    console.log(file);
  }
}
const browser = await chromium.launch({
  ...(channel === 'chromium' ? {} : { channel }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const devices = values.mobile ? [true] : values.desktop ? [false] : [false, true];
  let overBudget = false;
  for (const mobile of devices) {
    if (await run(browser, mobile)) overBudget = true;
  }
  if (values.strict && overBudget) throw Error('Long reveal exceeded the frame budget');
} finally {
  await browser.close();
}
