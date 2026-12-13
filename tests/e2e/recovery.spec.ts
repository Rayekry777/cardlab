import { test, expect, startPack, savedState, manualReveal } from './fixtures';
import type { Page } from '@playwright/test';
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
test('fresh profile restores official ledger and mixed progress atomically', async ({
  page,
  browser,
  baseURL,
}) => {
  await manualReveal(page);
  const stage = await startPack(page);
  await stage.locator('.grab-zone').press('Enter');
  const cards = stage.locator('.fan-card > button');
  await expect(cards.first()).toHaveAttribute('aria-disabled', 'false');
  await cards.first().press('Enter');
  await expect(cards.first()).toHaveClass(/face-visible/);
  await cards.first().press('Enter');
  await expect(cards.first()).toHaveAccessibleName(/翻回正面/);
  const original = await savedState(page);
  await page.goto('/studio/?tab=files');
  const pending = page.waitForEvent('download');
  await button(page, '导出完整备份').click();
  const source = await (await pending).path();
  const next = await browser.newPage({ baseURL });
  try {
    await next.goto('/studio/?tab=files');
    await next.getByLabel('选择存档').setInputFiles(source);
    await button(next, '确认导入').click();
    await expect(next.getByText('导入完成')).toBeVisible();
    await next.goto('/');
    await expect(next.getByRole('button', { name: /翻开第/ })).toHaveCount(3);
    await expect(next.locator('.fan-card > button').first()).toHaveAccessibleName(/翻回正面/);
    expect(await savedState(next)).toEqual(original);
  } finally {
    await next.close();
  }
});
test('six positions resume on the first unrevealed group, update artwork without changing inventory', async ({
  page,
}) => {
  await page.goto('/studio/');
  await page.getByLabel('演出等级').selectOption({ label: '典藏' });
  await button(page, '卡包规则').click();
  await page.getByLabel('张数', { exact: true }).fill('6');
  await button(page, '发行私人卡包').click();
  await button(page, '开一包').click();
  await page.locator('.grab-zone').press('Enter');
  const cards = page.locator('.fan-card > button');
  await expect(cards.first()).toHaveAttribute('aria-disabled', 'false');
  for (let i = 0; i < 4; i++) {
    await cards.nth(i).press('Enter');
    await expect(cards.nth(i)).toHaveClass(/face-visible/);
  }
  await button(page, '下一组').click();
  await expect(cards).toHaveCount(2);
  await cards.first().press('Enter');
  await expect(cards.first()).toHaveClass(/face-visible/);
  await page.reload();
  await button(page, '私人收藏').click();
  await expect(page.getByText('Night Shift × 5')).toBeVisible();
  await button(page, '继续揭晓').click();
  await expect(cards).toHaveCount(2);
  await expect(page.getByRole('button', { name: /翻开第/ })).toHaveCount(1);
  await cards.last().press('Enter');
  await expect(button(page, '再开一包')).toBeVisible();
  await button(page, '← 返回私人收藏').click();
  await button(page, '制卡').click();
  await page.getByLabel('卡片名称').fill('Eclipse');
  await button(page, '更新已发行卡面').click();
  await expect(page.getByText('私人收藏和卡包已同步当前卡面')).toBeVisible();
  await button(page, '私人收藏').click();
  await expect(page.getByText('Eclipse × 6')).toBeVisible();
  await expect(page.getByText(/已开 1 包/)).toBeVisible();
  expect((await savedState(page)).openings).toHaveLength(0);
});
test('an interrupted transaction aborts the whole issue and a retry can commit once', async ({
  page,
}) => {
  await page.goto('/studio/');
  await button(page, '卡包规则').click();
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const req = put.call(this, value, key);
      if (this.name === 'studio' && key === 'revision') {
        IDBObjectStore.prototype.put = put;
        this.transaction.abort();
      }
      return req;
    };
  });
  await button(page, '发行私人卡包').click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.reload();
  await button(page, '私人收藏').click();
  await expect(button(page, '开一包')).toHaveCount(0);
  await button(page, '卡包规则').click();
  await button(page, '发行私人卡包').click();
  await expect(button(page, '开一包')).toHaveCount(1);
});
