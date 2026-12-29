import type { Page } from '@playwright/test';
import { expect, savedState, test } from './fixtures';
import { stormPack } from './storm-fixture.mjs';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function privateLedger(page: Page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('cardlab-v1');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('studio', 'readonly');
          const record = tx.objectStore('studio').get('workspace');
          tx.oncomplete = () => {
            db.close();
            const { events, batches } = record.result.data;
            resolve({ events, batches });
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
  );
}

async function watch(page: Page, expected: string) {
  const trigger = button(page, '重看特写');
  await trigger.click();
  const replay = page.getByRole('dialog', { name: '重看特写' });
  await expect(replay).toContainText(expected);
  await page.keyboard.press('Escape');
  await expect(replay).toHaveCount(0);
  await expect(trigger).toBeFocused();
}

test('private replays follow the selected copy across four-card groups without writing to the ledger', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const stage = await stormPack(page, { crossPage: true });
  await stage.locator('.grab-zone').press('Enter');
  const cards = stage.locator('.fan-card .holo-card');
  await expect(cards.first()).toHaveAttribute('aria-disabled', 'false');
  for (const i of [1, 2, 3]) {
    await cards.nth(i).press('Enter');
    await expect(cards.nth(i)).toHaveClass(/face-visible/);
  }
  await button(page, '下一组').click();
  await expect(cards).toHaveCount(1);
  await cards.first().press('Enter');
  await button(page, '本批售罄 · 返回').click();
  const shelf = page.locator('.specimen').filter({ hasText: 'Half Court' });
  const held = shelf.locator('.holo-card');
  await held.click();
  const before = await privateLedger(page);
  const copies = page.getByRole('combobox', { name: '选择持有的藏品' });
  await expect(copies.locator('option')).toHaveCount(2);
  await watch(page, '1/5');
  await copies.selectOption({ index: 1 });
  await button(page, '查看卡背').click();
  await watch(page, '2/5');
  await expect(button(page, '查看正面')).toBeVisible();
  await expect(copies.locator('option:checked')).toContainText('第 5 张');
  await button(page, '关闭检视').click();
  await expect(held).toBeFocused();
  expect(await privateLedger(page)).toEqual(before);
  expect((await savedState(page)).openings).toHaveLength(0);
});

test('a trial replay ends inside the same trial and leaves no issued pack', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/studio/');
  await page.getByLabel('演出等级').selectOption({ label: '签字' });
  await button(page, '卡包规则').click();
  await button(page, '试开一包').click();
  await page.locator('.grab-zone').press('Enter');
  const card = page.locator('.fan-card .holo-card').first();
  await expect(card).toHaveAttribute('aria-disabled', 'false');
  await card.press('Enter');
  await page.getByRole('button', { name: /放大查看/ }).click();
  await watch(page, '签字');
  await button(page, '关闭检视').click();
  await expect(page.getByRole('button', { name: /翻开第/ })).toHaveCount(3);
  await button(page, '← 结束试开').click();
  await button(page, '私人收藏').click();
  expect(await privateLedger(page)).toEqual({ events: [], batches: [] });
  expect((await savedState(page)).openings).toHaveLength(0);
});
