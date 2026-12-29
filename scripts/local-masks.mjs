// Optional MediaPipe fallback. These are unregistered inputs, never runtime URLs.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { existsSync, mkdirSync, writeFileSync, readFileSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';

const folder = 'var/cardlab/mask-input';
const refresh = process.argv.includes('--refresh-generated');
const limit = process.argv.slice(2).find((a) => /^\d+$/.test(a));
const pilot = process.argv.includes('--pilot')
  ? new Set(JSON.parse(readFileSync('scripts/art-pilot.json', 'utf8')).map((row) => row.id))
  : undefined;
if (pilot && existsSync('var/cardlab/audit/current.json')) {
  const audit = JSON.parse(readFileSync('var/cardlab/audit/current.json', 'utf8'));
  for (const face of audit.rows)
    if (face.origin && pilot.has(face.key.split('/')[0])) pilot.add(face.origin);
}
mkdirSync(folder, { recursive: true });
const vite = await createServer({
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 5274, strictPort: true, hmr: false },
});
await vite.listen();
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.CARDLAB_BROWSER_CHANNEL || 'chrome',
    args: ['--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(e.message));
  page.on('console', (e) => {
    if (e.type() === 'error') console.error(e.text());
  });
  const base = 'http://127.0.0.1:5274';
  await page.goto(base + '/favicon.svg');
  await page.goto(base + '/');
  const rows = JSON.parse(readFileSync('src/lib/data/nba-local-art.json', 'utf8')).cards;
  const results = { written: 0, existing: 0, manual: [] };
  for (const card of rows
    .filter((card) => !pilot || pilot.has(card.id))
    .sort((a, b) => Number(b.id.endsWith(':52')) - Number(a.id.endsWith(':52')))
    .slice(0, Number(limit ?? rows.length))) {
    const url = card.frontUrl;
    if (!url) continue;
    const hash = url.match(/^\/previews\/nba-local\/([a-f0-9]{64})\.(?:png|jpeg|webp)$/)?.[1];
    if (!hash) continue;
    const path = folder + '/' + hash + '.png';
    const legacy = 'static/previews/nba-local/masks/' + hash + '.png';
    if (card.inkMaskUrl || (!refresh && (existsSync(path) || existsSync(legacy)))) {
      results.existing++;
      continue;
    }
    try {
      if (
        createHash('sha256')
          .update(readFileSync('static' + url))
          .digest('hex') !== hash
      )
        throw Error('Source digest mismatch: ' + card.id);
      const data = await page.evaluate(async (url) => {
        const { segment } = await import('/src/lib/studio/segment.ts');
        const image = new Image();
        image.src = url;
        await image.decode();
        return segment(image);
      }, url);
      const temporary = path + '.' + process.pid + '.tmp';
      writeFileSync(temporary, Buffer.from(data.split(',')[1], 'base64'), { flag: 'wx' });
      renameSync(temporary, path);
      results.written++;
    } catch (error) {
      results.manual.push(card.id);
      if (results.manual.length < 4) console.error(String(error).slice(0, 600));
      if (results.manual.length >= 6 && !results.written) throw error;
    }
    if (results.written % 50 === 1) console.log(card.id, results.written);
  }
  mkdirSync('var/qa/showcase', { recursive: true });
  writeFileSync('var/qa/showcase/masks.json', JSON.stringify(results, null, 2));
  console.log(results);
  console.log(
    'Stage registered masks with python -m pipeline.gallery_build',
    pilot ? '--pilot' : '--all',
  );
} finally {
  await browser?.close();
  await vite.close();
}
