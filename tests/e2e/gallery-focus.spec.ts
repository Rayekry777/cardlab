import { test, expect, savedState } from './fixtures';

test('a full shelf has one live preview, no nested buttons and no stale preview after navigation', async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/#collection');
  const shelf = page.locator('.card-grid');
  const tiles = shelf.locator('[data-entry]');
  await expect(tiles).toHaveCount(24);
  const before = await savedState(page);
  const first = tiles.first();
  await expect(first.locator('.holo-card.preview')).toBeVisible();
  await expect(tiles.locator('button')).toHaveCount(0);
  const live = shelf.locator('[data-live=true]');
  if (info.project.name === 'mobile') {
    await first.scrollIntoViewIfNeeded();
    const box = (await first.boundingBox())!;
    const x = box.x + box.width * 0.4,
      y = box.y + box.height * 0.45;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await expect(live).toHaveCount(1);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(live).toHaveCount(0);
    await expect(page.locator('.detail')).toHaveCount(0);
    const room = page.locator('.room');
    await room.evaluate((node) => {
      node.addEventListener('scrollend', () => node.setAttribute('data-swipe-ended', 'true'), {
        once: true,
      });
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: y - 90 }],
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    await expect(page.locator('.detail')).toHaveCount(0);
    // A tap during kinetic scrolling is intercepted by the browser to stop scrolling.
    // Finish that gesture before simulating a separate, intentional tap.
    await expect(room).toHaveAttribute('data-swipe-ended', 'true');
    await expect(page.locator('.detail')).toHaveCount(0);
    await first.scrollIntoViewIfNeeded();
    await first.tap();
  } else {
    for (const i of [0, 1, 2, 1, 0]) {
      await tiles.nth(i).hover();
      await expect(live).toHaveCount(1);
      await expect(tiles.nth(i)).toHaveAttribute('data-live', 'true');
    }
    await first.click();
  }
  const detail = page.locator('.detail');
  await expect(detail).toBeVisible();
  await expect(live).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(tiles.nth(1)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(tiles.nth(2)).toBeFocused();
  await expect(tiles.nth(2)).toHaveAttribute('data-live', 'true');
  await page.getByRole('searchbox').fill('no matching checklist player');
  await expect(tiles).toHaveCount(0);
  await expect(live).toHaveCount(0);
  expect(await savedState(page)).toEqual(before);
});

test('reduced motion preserves a labelled missing-art entry and allows direct inspection', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#collection');
  await page.getByRole('searchbox').fill('TCA-LBJ');
  const tile = page.locator('[data-entry="topps-chrome-autographs:TCA-LBJ"]');
  await expect(tile).toBeVisible();
  await tile.hover();
  await expect(tile.locator('canvas')).toHaveCount(0);
  await expect(tile.locator('.sim-tag')).toContainText('临时模拟');
  await tile.click();
  await expect(page.locator('.detail .details strong').first()).toContainText('临时模拟');
  await page.getByRole('link', { name: '放大正面', exact: true }).click();
  const loupe = page.locator('.loupe');
  await expect(loupe.locator('.composition .card-front .card-image')).toBeVisible();
  await loupe.getByRole('button', { name: '放大一级' }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '查看卡背', exact: true }).click();
  await expect(page.locator('.detail .details strong').first()).toContainText('背面待核实');
  await page.getByRole('link', { name: '放大卡背', exact: true }).click();
  await expect(loupe.locator('.composition .card-back img')).toBeVisible();
});
