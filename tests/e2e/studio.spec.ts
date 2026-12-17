import { test, expect, expectNoOverflow, startPack, savedState } from './fixtures';

import type { Page } from '@playwright/test';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const archive = async (page: Page, name: string) => {
  const pending = page.waitForEvent('download');
  await button(page, name).click();
  return (await pending).path();
};
async function restore(page: Page, file: string) {
  await page.getByLabel('选择存档').setInputFiles(file);
  await button(page, '确认导入').click({ timeout: 6000 });
  await expect(page.getByText('导入完成')).toBeVisible();
}
test('hybrid opening persists each default face and credits a single pack', async ({ page }) => {
  await page.addInitScript(() => {
    const id = crypto.randomUUID.bind(crypto);
    let i = 0;
    crypto.randomUUID = () => (++i === 2 ? 'a3b05545-f877-48b9-b140-00000000014d' : id());
  });
  const stage = await startPack(page);
  const opening = (await savedState(page)).table[0].opening;
  expect(opening.cards.map((c) => c.id)).toEqual([
    'base:91',
    'base:154',
    'base:36',
    'generation-rising-refractor-red:GR-15',
  ]);
  const expected = ['front', 'front', 'front', 'unseen'];
  await stage.locator('.grab-zone').press('Enter');
  for (let i = 0; i < 2; i++) {
    if (i) await page.reload();
    const cards = stage.locator('.fan-card > button');
    await expect(cards).toHaveCount(4);
    if (i) await page.setViewportSize({ width: 390, height: 800 });
    await expect(cards.first()).toBeVisible();
    await expect
      .poll(async () => (await cards.first().boundingBox())?.width ?? 0)
      .toBeGreaterThan(96);
    await expect(cards.first()).toHaveAttribute('aria-disabled', 'false');
    for (const [n, face] of expected.entries()) {
      if (face === 'front') await expect(cards.nth(n)).toHaveClass(/face-visible/);
      else await expect(cards.nth(n)).toHaveAccessibleName('翻开第 ' + (n + 1) + ' 张卡');
    }
    expect((await savedState(page)).openings).toHaveLength(1);
  }
});
test('reload during an unfinished IndexedDB write recovers only the pending pack rules', async ({
  page,
}) => {
  await page.goto('/studio/');
  await page.getByLabel('卡片名称').fill('Midnight');
  await button(page, '卡包规则').click();
  await expect(page.getByLabel('卡包名称')).toBeVisible();
  // Keep the real transaction open until the document unloads, even on a fast machine.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const request = put.call(this, value, key);
      if (this.name === 'studio' && key === 'revision') {
        IDBObjectStore.prototype.put = put;
        const deadline = performance.now() + 10000;
        const keepOpen = () => {
          if (performance.now() < deadline) this.get('revision').onsuccess = keepOpen;
        };
        keepOpen();
        document.documentElement.dataset.pendingWrite = 'yes';
      }
      return request;
    };
  });
  await page.getByLabel('卡包名称').fill('Orbit');
  await button(page, '制卡').click();
  await expect(page.locator('html')).toHaveAttribute('data-pending-write', 'yes');
  await expect(page.getByLabel('卡包名称')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('卡片名称')).toHaveValue('Midnight');
  await button(page, '卡包规则').click();
  await expect(page.getByLabel('卡包名称')).toHaveValue('Orbit');
  await button(page, '制卡').click();
  await expect(page.getByLabel('卡片名称')).toBeVisible();
  expect(
    await page.evaluate(() => sessionStorage.getItem('cardlab:studio:pending-rules')),
  ).toBeNull();
  await page.reload();
  await button(page, '卡包规则').click();
  await expect(page.getByLabel('卡包名称')).toHaveValue('Orbit');
});
test('finite issue, draft restoration, trial isolation and fresh browser backup', async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto('/studio/');
  await expect(page.getByLabel('卡片名称')).toBeVisible();
  await page.getByLabel('卡片名称').fill('Midnight');
  await button(page, '卡包规则').click();
  await page.getByLabel('发行模式').selectOption({ label: '有限发行' });
  await page.getByLabel('每盒包数').fill('1');
  await page.getByLabel('卡包名称').fill('Orbit');
  await button(page, '制卡').click();
  await expect(page.getByLabel('卡片名称')).toHaveValue('Midnight');
  await page.reload();
  await button(page, '卡包规则').click();
  await expect(page.getByLabel('卡包名称')).toHaveValue('Orbit');
  await button(page, '试开一包').click();
  await page.locator('.grab-zone').press('Enter');
  await button(page, '返回编辑').click({ timeout: 6500 });
  await button(page, '发行私人卡包').click();
  await expect(page.getByText(/已开 0 包/)).toBeVisible();
  const pack = await archive(page, '导出卡包');
  await button(page, '开一包').click();
  await page.locator('.grab-zone').press('Enter');
  await button(page, '本批售罄 · 返回').click({ timeout: 6500 });
  await expect(page.getByText('Midnight × 4')).toBeVisible();
  await expectNoOverflow(page);
  await button(page, '文件与备份').click();
  const backup = await archive(page, '导出完整备份');
  const fresh = await browser.newPage({ baseURL });
  try {
    await fresh.goto('/studio/?tab=files');
    await restore(fresh, backup);
    await restore(fresh, pack);
    await button(fresh, '私人收藏').click();
    await expect(button(fresh, '已售罄')).toBeDisabled();
    await expect(fresh.getByText('Midnight × 4')).toBeVisible();
    expect((await savedState(fresh)).openings).toHaveLength(0);
  } finally {
    await fresh.close();
  }
});
test('professional brush and undo survive a portable card file', async ({ page }) => {
  await page.goto('/studio/');
  await page.getByLabel('卡片名称').fill('Brush');
  await page
    .locator('input[type=file][multiple]')
    .setInputFiles('static/previews/topps-2025-26/vj-edgecombe-helix-superfractor.jpg');
  await expect(button(page, '人物遮罩')).toBeEnabled({ timeout: 15000 });
  await button(page, '人物遮罩').click();
  const mask = page.locator('.mask');
  await mask.locator('canvas').click();
  await mask.getByRole('button', { name: '撤销', exact: true }).click();
  await mask.getByRole('button', { name: '重做', exact: true }).click();
  await button(page, '应用遮罩').click();
  const file = await archive(page, '导出工程');
  await button(page, '删除工程').evaluate((b) => {
    window.confirm = () => true;
    (b as HTMLButtonElement).click();
  });
  await button(page, '文件与备份').click();
  await restore(page, file);
  await button(page, '制卡').click();
  await page.locator('.item').filter({ hasText: 'vj-edgecombe' }).click();
  await expect(button(page, '恢复自动轮廓')).toBeVisible();
  await expectNoOverflow(page);
});

test('material proof shows four usable samples with or without a personal gallery', async ({
  page,
}) => {
  await page.goto('/proof/');
  const cards = page.locator('.proof .holo-card');
  await expect(cards).toHaveCount(4);
  await expect(page.locator('.proof .image-unavailable')).toHaveCount(0);
  await expect(page.locator('.proof section p').first()).toContainText(/基础卡|印刷覆膜/);
  await button(page, '右倾').click();
  await button(page, '关闭反光').click();
  await expect(button(page, '开启反光')).toBeVisible();
  await cards.first().click();
  await expect(cards).toHaveCount(1);
  await cards.first().click();
  await expect(cards).toHaveCount(4);
});
