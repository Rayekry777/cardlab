import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const browser = await chromium.launch({
  channel: process.env.CARDLAB_BROWSER_CHANNEL || 'chrome',
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 704 } });
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') console.log(m.text().slice(0, 400));
  });
  page.on('pageerror', (e) => console.log(e.message));
  await page.goto(process.env.CARDLAB_URL || 'http://127.0.0.1:5281');
  mkdirSync('var/qa/showcase', { recursive: true });
  const wait = (ms) => page.waitForTimeout(ms);
  const shot = (name) => page.screenshot({ path: 'var/qa/showcase/' + name + '.jpg', quality: 92 });
  const target = page.locator('.grab-zone');
  await target.waitFor({ timeout: 10000 });
  await wait(1250);
  await shot('sealed');
  const b = await target.boundingBox();
  const x = b.x + b.width * 0.1,
    y = b.y + b.height * 0.5;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + b.width * 0.4, y - 18, { steps: 12 });
  await wait(350);
  await shot('half');
  await page.mouse.move(x + b.width * 1.22, y - 18, { steps: 8 });
  await page.mouse.up();
  await wait(410);
  await shot('burst');
  await wait(1700);
  await shot('spread');
  console.log(
    'table',
    await page.locator('.fan-card').count(),
    'waiting',
    await page.locator('.waiting').count(),
  );
} finally {
  await browser.close();
}
