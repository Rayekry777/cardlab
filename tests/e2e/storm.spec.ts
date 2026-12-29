import type { Locator, Page } from '@playwright/test';
import { test, expect, expectNoOverflow } from './fixtures';
import { stormPack } from './storm-fixture.mjs';

const slot = (stage: Locator, n: number) => stage.locator(`.fan-card[data-card-index="${n}"]`);
const card = (stage: Locator, n: number) => slot(stage, n).locator('.holo-card');

async function deal(stage: Locator) {
  await stage.locator('.grab-zone').press('Enter');
  await expect(card(stage, 1)).toHaveAttribute('aria-disabled', 'false', { timeout: 12000 });
  await expect(card(stage, 0)).toHaveClass(/face-visible/);
  await expect(stage.locator('.fan-card .opaque-sleeve')).toHaveCount(3);
}

async function openWide(stage: Locator) {
  await card(stage, 1).press('Space');
  await expect(slot(stage, 1).getByText(/模拟印号.*1\/5/)).toBeVisible();
  await expect
    .poll(() => card(stage, 1).evaluate((el) => el.clientWidth / el.clientHeight))
    .toBeCloseTo(7 / 5, 1);
}

async function complete(page: Page, stage: Locator) {
  await expect(page.getByRole('button', { name: /本批售罄/ })).toBeEnabled();
  await expect(stage.locator('.fan-card .opaque-sleeve')).toHaveCount(0);
  await expectNoOverflow(page);
}

test('public four-slot fixture keeps the same hidden copies after returning', async ({ page }) => {
  const stage = await stormPack(page);
  await deal(stage);
  await openWide(stage);
  await page.getByRole('button', { name: /返回私人收藏/ }).click();
  await page.reload();
  await page.getByRole('button', { name: '继续揭晓' }).click();
  await expect(slot(stage, 1).getByText(/模拟印号.*1\/5/)).toBeVisible();
  await expect(stage.locator('.fan-card .opaque-sleeve')).toHaveCount(2);
  await card(stage, 2).press('Enter');
  await expect(card(stage, 2)).toHaveClass(/face-visible/);
  await card(stage, 3).press('Enter');
  await complete(page, stage);
});

test('an anonymous deal, a wide close-up and a single tap on the next slot', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const stage = await stormPack(page);
  await deal(stage);
  await expect(stage).toHaveAttribute('data-impact', '1');
  // The concealed DOM must not reveal the edition through a preloaded image,
  // material class, plate number, or an early accessible label.
  await expect(stage.locator('.table-serial')).toHaveCount(0);
  for (const index of [1, 2, 3]) {
    await expect(card(stage, index)).not.toHaveClass(/\b(?:prism|refractor|gold|superfractor)\b/);
    await expect(slot(stage, index)).not.toHaveAttribute('data-tier', /.+/);
    await expect(card(stage, index).locator('.card-front img')).toHaveCount(0);
    await expect(card(stage, index)).toHaveAccessibleName(`翻开第 ${index + 1} 张卡`);
  }
  await card(stage, 1).press('Space');
  await expect(stage).toHaveAttribute('data-storm', 'reveal');
  await expect(stage).toHaveAttribute('data-storm-tier', '2');
  await expect(stage).toHaveAttribute('data-storm-slot', '1');
  await expect(stage).toHaveAttribute('data-impact', '2');
  const next = stage.locator('[data-quick-turn="2"]');
  if (test.info().project.name === 'mobile') await next.tap();
  else await next.click();
  await expect(stage).toHaveAttribute('data-storm-slot', '2');
  await expect(stage).toHaveAttribute('data-storm-tier', '3');
  await expect(card(stage, 2)).toHaveClass(/face-visible/);
  await expect(stage).not.toHaveAttribute('data-storm', 'reveal');
  await expect(slot(stage, 1).getByText(/模拟印号.*1\/5/)).toBeVisible();
  await card(stage, 3).press('Enter');
  await complete(page, stage);
});

for (const mode of ['quiet', 'reduced'] as const) {
  test(`${mode} skips storm impacts without losing the anonymous or numbered cards`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: mode === 'reduced' ? 'reduce' : 'no-preference' });
    const stage = await stormPack(page, { show: mode === 'quiet' ? 'quiet' : 'classic' });
    await deal(stage);
    await expect(stage).toHaveAttribute('data-impact', '0');
    await openWide(stage);
    await expect(stage).not.toHaveAttribute('data-storm', 'reveal');
    await card(stage, 2).press('Space');
    await expect(card(stage, 2)).toHaveClass(/face-visible/);
    await card(stage, 3).press('Enter');
    await complete(page, stage);
    await expect(stage).toHaveAttribute('data-impact', '0');
  });
}

test('skip cancels the deal only, and a later copy of the same edition owns its own shot', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const stage = await stormPack(page, { crossPage: true });
  await stage.locator('.grab-zone').press('Enter');
  await stage.getByRole('button', { name: '跳过动画', exact: true }).press('Enter');
  await expect(stage).not.toHaveAttribute('data-storm', /.+/);
  await expect(stage.locator('.fan-card .opaque-sleeve')).toHaveCount(3);
  await openWide(stage);
  await expect(stage).toHaveAttribute('data-storm-slot', '1');
  await page.keyboard.press('Escape');
  await expect(stage).not.toHaveAttribute('data-storm', /.+/);
  for (const n of [2, 3]) {
    await card(stage, n).press('Enter');
    await expect(card(stage, n)).toHaveClass(/face-visible/);
  }
  await page.getByRole('button', { name: '下一组', exact: true }).press('Enter');
  await expect(stage.locator('.fan-card')).toHaveCount(1);
  await expect(card(stage, 0)).toHaveAccessibleName(/^翻开第 [15] 张卡$/);
  await expect(stage).not.toHaveAttribute('data-storm', /.+/);
  await expect(stage.locator('.table-serial')).toHaveCount(0);
  await card(stage, 0).press('Enter');
  await expect(stage).toHaveAttribute('data-storm-slot', '4');
  await expect(slot(stage, 0).getByText(/模拟印号.*2\/5/)).toBeVisible();
  await complete(page, stage);
  await page.keyboard.press('Escape');
  await slot(stage, 0)
    .getByRole('button', { name: /^放大查看/ })
    .click();
  const detail = page.getByRole('dialog', { name: '卡片检视' });
  await detail.getByRole('button', { name: '重看特写', exact: true }).click();
  const replay = page.getByRole('dialog', { name: '重看特写', exact: true });
  await expect(replay.getByText(/模拟印号\s*2\/5/)).toBeVisible();
  await expect
    .poll(() =>
      replay.locator('.holo-card').evaluate((node) => node.clientWidth / node.clientHeight),
    )
    .toBeCloseTo(7 / 5, 1);
  await page.keyboard.press('Escape');
  await expect(detail.getByText(/模拟印号\s*2\/5/)).toBeVisible();
});
