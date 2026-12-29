import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';

/** @param {string | Buffer} bytes */
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
/**
 * @param {string} path
 * @param {unknown} data
 */
const save = (path, data) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data));
};

// Run the actual CLI entry point in an isolated node:test process. All four
// inputs and the native PNG are synthetic. Never open the operator's catalogue.
test('native source intake', async (t) => {
  const cwd = process.cwd();
  const originalArgs = process.argv;
  const root = mkdtempSync(join(tmpdir(), 'cardlab-intake-'));
  t.after(() => {
    process.argv = originalArgs;
    process.chdir(cwd);
    assert.equal(dirname(root), resolve(tmpdir()));
    rmSync(root, { recursive: true, force: true });
  });
  process.chdir(root);
  process.argv = [...originalArgs.slice(0, 2), 'var/qa/selection.json'];
  save('docs/nba-art-quality.json', { productId: 'synthetic', sides: [] });
  save('src/lib/data/nba-local-art.json', { cards: [] });
  save('src/lib/hobby/data/v1.json', {
    events: [{ id: 'fixture', group: 'sample' }],
    groups: { sample: { 1: ['Example Player', 'Example Team'] } },
  });

  const browser = await chromium.launch({
    channel: process.env.CARDLAB_BROWSER_CHANNEL || 'chrome',
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 601;
    canvas.height = 841;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('Canvas unavailable for test fixture');
    ['#646350', '#dc1414', '#5a636e', '#6478b4'].forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.fillRect((i % 2) * 301, Math.floor(i / 2) * 421, 301, 421);
    });
    return canvas.toDataURL().split(',')[1];
  });
  const raw = Buffer.from(png, 'base64');
  const input = {
    face: 'fixture:1/front',
    safeToReuse: true,
    replacement: true,
    referenceOnly: true,
    note: 'Reference only. Synthetic color chart.',
    sourcePage: 'https://example.invalid/card',
    originalImageUrl: 'https://example.invalid/image',
    rawPath: 'var/qa/chart.png',
    rawSha256: hash(raw),
    displaySha256: null,
    width: 601,
    height: 841,
    corners: [
      [0, 0],
      [600, 0],
      [600, 840],
      [0, 840],
    ],
    gainRGB: [1.1, 1, 0.9],
    foilChromaKnee: 95,
  };
  mkdirSync(dirname(input.rawPath), { recursive: true });
  writeFileSync(input.rawPath, raw);

  // Observe requests even if a future version silently catches network errors.
  /** @type {string[]} */
  const attempts = [];
  /** @type {typeof globalThis.fetch} */
  const blockFetch = (url) => {
    attempts.push(String(url));
    throw Error('Network forbidden in native intake');
  };
  t.mock.method(globalThis, 'fetch', blockFetch);
  const launch = chromium.launch.bind(chromium);
  /** @type {typeof launch} */
  const offlineLaunch = async (options) => {
    const b = await launch(options);
    const open = b.newPage.bind(b);
    /** @type {typeof open} */
    const offlinePage = async (opts) => {
      const p = await open({ ...opts, offline: true });
      p.on('request', (req) => attempts.push(req.url()));
      return p;
    };
    t.mock.method(b, 'newPage', offlinePage);
    return b;
  };
  t.mock.method(chromium, 'launch', offlineLaunch);
  let run = 0;
  /**
   * @param {Omit<typeof input, 'referenceOnly'> & {referenceOnly?: boolean}} item
   * @param {RegExp | {actual: string, expected: string}} [error]
   */
  const intake = async (item, error) => {
    const selected = [item];
    save(process.argv[2], selected);
    const dir = join('var/cardlab/intake', hash(JSON.stringify(selected)).slice(0, 16));
    const manifest = join(dir, 'cards.json');
    // Each import exercises the whole CLI, including its startup checks and finally block.
    const job = import(
      new URL('../../scripts/intake-native.mjs?run=' + ++run, import.meta.url).href
    );
    if (error) {
      await assert.rejects(job, error);
      assert.equal(existsSync(manifest), false);
      return;
    }
    await job;
    const result = JSON.parse(readFileSync(manifest, 'utf8'));
    assert.equal(result.productId, 'synthetic');
    assert.equal(result.cards.length, 1);
    return { card: result.cards[0], dir };
  };
  await t.test('rejects a mismatched original digest before processing', async () => {
    const wrong = '0'.repeat(64);
    await intake({ ...input, rawSha256: wrong }, { actual: hash(raw), expected: wrong });
  });
  await t.test('rejects mirrored corner winding', async () => {
    await intake(
      { ...input, corners: [...input.corners].reverse() },
      /Mirrored or crossed corners/,
    );
  });
  await t.test('does not treat small photos as references implicitly', async () => {
    const { referenceOnly, ...regular } = input;
    assert.equal(referenceOnly, true);
    await intake(regular, /insufficient native extent/);
  });
  await t.test(
    'keeps native dimensions and original bytes, calibrates only the derivative',
    async () => {
      const accepted = await intake(input);
      assert(accepted);
      const { card, dir } = accepted;
      assert.equal(card.originalSha256, hash(raw));
      assert.deepEqual(readFileSync(join(dir, card.originalFile)), raw);
      assert.deepEqual(readFileSync(input.rawPath), raw);
      assert.match(card.reviewNote, /Reference only.*600x840 px/);
      const result = readFileSync(join(dir, card.file));
      assert.equal(card.sha256, hash(result));
      const [width, height, warm, foil, neutral, cool] = await page.evaluate(async (bytes) => {
        const img = new Image();
        img.src = 'data:image/png;base64,' + bytes;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw Error('Canvas unavailable for derivative checks');
        ctx.drawImage(img, 0, 0);
        /** @type {(x: number, y: number) => number[]} */
        const pixel = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data);
        return [
          canvas.width,
          canvas.height,
          pixel(10, 10),
          pixel(590, 10),
          pixel(10, 830),
          pixel(590, 830),
        ];
      }, result.toString('base64'));
      assert.deepEqual([width, height], [600, 840]);
      assert.deepEqual(warm, [110, 99, 72, 255]);
      assert.deepEqual(neutral, [99, 99, 99, 255]);
      assert.deepEqual(cool, [110, 120, 162, 255]);
      /** @type {(channels: number[]) => number} */
      const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
      assert(Math.abs(luma(foil) - luma([242, 20, 18])) <= 0.5);
      assert(Math.abs(foil[0] - foil[2] - 123) <= 1);
    },
  );
  assert.deepEqual(attempts, []);
});
