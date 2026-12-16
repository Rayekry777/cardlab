import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
const root = 'var/qa/pilot';
mkdirSync(root, { recursive: true });
const browser = await chromium.launch({ channel: process.env.CARDLAB_BROWSER_CHANNEL || 'chrome' });
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 940 },
    reducedMotion: 'reduce',
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto((process.env.CARDLAB_URL || 'http://127.0.0.1:5281') + '/studio/?tab=admin');
  await page.getByText('逐面复核 · 载入全量清单').click();
  await page.locator('.review .proof').waitFor({ timeout: 20000 });
  const pilot = [];
  for (let i = 0; i < 10; i++) {
    const sample = page.locator('.review .sample');
    await sample.locator('img').first().waitFor({ state: 'attached' });
    await sample.locator('img').evaluateAll((images) => Promise.all(images.map((x) => x.decode())));
    await page.waitForTimeout(180);
    const title = await page.locator('.review h3').innerText();
    pilot.push(await page.locator('.review .proof p').first().innerText());
    console.log(i, title);
    await sample.screenshot({ path: root + '/' + i + '.jpg', quality: 94 });
    if (i === 0) {
      await page.getByText('放大检查与翻面').click();
      await page.locator('dialog[open]').first().waitFor();
      await page.keyboard.press('Escape');
    }
    if (i < 9) await page.getByRole('button', { name: '下一面', exact: true }).click();
  }
  if (new Set(pilot).size !== 10) throw Error('pilot selection');
  await page.getByLabel('复核系列').selectOption('all');
  await page.getByLabel('查找版别').fill('TT-16');
  await page.locator('.review h3').waitFor();
  const stats = await page.evaluate(async () => {
    const { checklist } = await import('/src/lib/cards/manifest.ts');
    const { catalogProof } = await import('/src/lib/nba-catalog.ts');
    const parser = new DOMParser();
    const seen = new Set();
    let faces = 0,
      svg = 0;
    const bad = [];
    for (const c of checklist()) {
      const art = catalogProof(c);
      for (const url of [art.frontUrl, art.backUrl]) {
        if (!url) bad.push(c.id);
        faces++;
      }
      for (const url of [
        art.frontUrl,
        art.backUrl,
        art.layerMask,
        art.foilMaskUrl,
        art.overlayUrl,
      ]) {
        if (!url?.startsWith('data:image/svg+xml') || seen.has(url)) continue;
        seen.add(url);
        const xml = parser.parseFromString(
          decodeURIComponent(url.slice(url.indexOf(',') + 1)),
          'image/svg+xml',
        );
        if (
          xml.querySelector('parsererror,script,foreignObject') ||
          xml.documentElement.localName !== 'svg'
        )
          bad.push(c.id);
        svg++;
      }
    }
    return { faces, svg, bad };
  });
  writeFileSync(root + '/results.json', JSON.stringify({ pilot, stats, errors }, null, 2));
  console.log(JSON.stringify(stats).slice(0, 200));
  if (stats.faces !== 24402 || stats.bad.length || errors.length)
    throw Error('review failed ' + errors.join(',').slice(0, 300));
} finally {
  await browser.close();
}
