import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const root = 'var/qa/showcase';
mkdirSync(root, { recursive: true });
const url = process.env.CARDLAB_URL || 'http://127.0.0.1:5281';
const browser = await chromium.launch({
  channel: process.env.CARDLAB_BROWSER_CHANNEL || 'chrome',
  args: ['--enable-unsafe-swiftshader'],
});
try {
  for (const mobile of [false, true]) {
    const viewport = mobile ? { width: 390, height: 844 } : { width: 1024, height: 704 };
    const context = await browser.newContext({
      viewport,
      hasTouch: mobile,
      isMobile: mobile,
      reducedMotion: 'no-preference',
      recordVideo: { dir: root + '/raw', size: viewport },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.addInitScript(() => {
      // Replay an ordinary seed. Do not replace a draw or edit a collectible.
      let calls = 0;
      const id = crypto.randomUUID.bind(crypto);
      crypto.randomUUID = () => (++calls === 2 ? 'a3b05545-f877-48b9-b140-00000000014d' : id());
    });
    const pause = (t) => page.waitForTimeout(t);
    const label = mobile ? 'phone' : 'desktop';
    try {
      await page.goto(url);
      const seal = page.locator('.grab-zone');
      await seal.waitFor();
      await pause(1600);
      const b = await seal.boundingBox();
      const x = b.x + 0.08 * b.width,
        y = b.y + 0.25 * b.height;
      const cdp = await context.newCDPSession(page);
      const touch = (type, x, y) =>
        cdp.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
        });
      if (mobile) await touch('touchStart', x, y);
      else {
        await page.mouse.move(x, y);
        await page.mouse.down();
      }
      for (let i = 1; i <= 28; i++) {
        const p = x + (b.width * i) / 26,
          q = y - i * 0.52;
        if (mobile) await touch('touchMove', p, q);
        else await page.mouse.move(p, q);
        if (i === 10) await pause(380);
        await pause(16);
      }
      if (mobile) await touch('touchEnd');
      else await page.mouse.up();
      const rare = page.locator('[data-card-index="3"] .holo-card[aria-disabled=false]');
      await rare.waitFor();
      await pause(670);
      await page.screenshot({ path: root + '/hybrid-' + label + '.jpg', quality: 94 });
      if (mobile) await rare.tap();
      else await rare.press('Enter');
      await pause(1250);
      await page.locator('[data-card-index="3"] .inspect-affordance button').click();
      await pause(700);
      const card = page.locator('.detail .holo-card');
      const box = await card.boundingBox();
      const mid = box.y + box.height * 0.48;
      if (mobile) await touch('touchStart', box.x + 0.12 * box.width, mid);
      for (let n = 0; n < 44; n++) {
        const px = box.x + box.width * (0.5 - 0.38 * Math.cos(n / 7)),
          py = mid + 0.22 * box.height * Math.sin(n / 7);
        if (mobile) await touch('touchMove', px, py);
        else await page.mouse.move(px, py);
        await pause(18);
      }
      if (mobile) await touch('touchEnd');
      await pause(550);
      await page.goto(url + '/proof/');
      for (const name of ['正视', '左倾', '右倾', '正视']) {
        await page.getByRole('button', { name, exact: true }).click();
        await pause(880);
      }
      console.log(label, 'recorded');
    } finally {
      const video = page.video();
      await context.close();
      await video.saveAs(root + '/review-' + label + '.webm');
    }
  }
} finally {
  await browser.close();
}
