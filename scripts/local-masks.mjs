// Optional local-only build step. Original scans and public bundles remain untouched.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
const folder = 'static/previews/nba-local/masks';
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
    .sort((a, b) => Number(b.id.endsWith(':52')) - Number(a.id.endsWith(':52')))
    .slice(0, Number(process.argv[2] || rows.length))) {
    const url = card.frontUrl;
    if (!url) continue;
    const hash = url.match(/([a-f0-9]{64})\./)?.[1];
    if (!hash) continue;
    const path = folder + '/' + hash + '.png';
    if (existsSync(path)) {
      results.existing++;
      continue;
    }
    try {
      const data = await page.evaluate(async (url) => {
        const { segment } = await import('/src/lib/studio/segment.ts');
        const image = new Image();
        image.src = url;
        await image.decode();
        return segment(image);
      }, url);
      writeFileSync(path, Buffer.from(data.split(',')[1], 'base64'), { flag: 'wx' });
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
} finally {
  await browser?.close();
  await vite.close();
}
