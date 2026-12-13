import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const browser = await chromium.launch({
  channel: process.env.CARDLAB_BROWSER_CHANNEL || 'chrome',
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1220, height: 790 } });
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') console.log(m.text().slice(0, 500));
  });
  page.on('pageerror', (e) => console.log(e.message));
  await page.goto((process.env.CARDLAB_URL || 'http://127.0.0.1:5281') + '/proof');
  await page.waitForSelector('.view', { timeout: 12000 });
  mkdirSync('var/qa/showcase', { recursive: true });
  for (const [name, button] of [
    ['front', '正视'],
    ['left', '左倾'],
    ['right', '右倾'],
    ['off', '关闭反光'],
  ]) {
    await page.getByRole('button', { name: button, exact: true }).click();
    await page.waitForTimeout(840);
    console.log(name, await page.locator('.optics.ready').count());
    await page.screenshot({ path: 'var/qa/showcase/' + name + '.jpg', quality: 92 });
  }
} finally {
  await browser.close();
}
