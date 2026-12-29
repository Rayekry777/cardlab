import { expect, savedState, startPack, test } from './fixtures';

test('a first red reveal has one accent, a stable stamp, and the same copy in the gallery', async ({
  page,
}) => {
  // This seed naturally draws the official Generation Rising red /5 in the fourth slot.
  const seed = 'a3b05545-f877-48b9-b140-00000000014d';
  await page.addInitScript((value) => {
    const randomId = crypto.randomUUID.bind(crypto);
    let calls = 0;
    crypto.randomUUID = () =>
      ++calls === 2 ? (value as ReturnType<Crypto['randomUUID']>) : randomId();
  }, seed);
  const stage = await startPack(page);
  const opening = (await savedState(page)).table[0].opening;
  expect(opening.cards[3].id).toBe('generation-rising-refractor-red:GR-15');
  await page.getByRole('button', { name: '关闭音效' }).click();
  await stage.locator('.grab-zone').press('Enter');
  const slot = stage.locator('[data-card-index="3"]');
  const flip = slot.locator('.holo-card');
  await expect(flip).toHaveAttribute('aria-disabled', 'false', { timeout: 12000 });
  // Count stage impacts after the tear. The renderer can reuse a canvas
  // or switch to static lighting without adding any nodes.
  const reduced = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const impactsBefore = Number(await stage.getAttribute('data-impact'));
  expect(impactsBefore).toBe(reduced ? 0 : 1);
  const expected = String(impactsBefore + (reduced ? 0 : 1));
  await flip.press('Space');
  await expect(slot.getByText(/模拟印号.*1\/5/)).toBeVisible();
  await expect(stage).toHaveAttribute('data-impact', expected);
  await flip.press('Enter');
  await expect(flip).not.toHaveClass(/face-visible/);
  await flip.press('Enter');
  const magnify = slot.getByRole('button', { name: /^放大查看/ });
  await magnify.click();
  const detail = page.getByRole('dialog', { name: '卡片检视' });
  const copy = `CL-${opening.id}-04`;
  await expect(detail.getByText(copy)).toBeVisible();
  await expect(detail.getByText('1/5', { exact: true })).toBeVisible();
  await detail.getByRole('button', { name: '关闭检视' }).click();
  await expect(stage).toHaveAttribute('data-impact', expected);
  await page.reload();
  await expect(page.getByRole('button', { name: '开启音效' })).toBeVisible();
  await page.getByRole('button', { name: '收藏室', exact: true }).click();
  const room = page.getByRole('dialog', { name: '收藏室', exact: true });
  await room.getByRole('searchbox').fill('GR-15');
  await room.locator('[data-entry="generation-rising-refractor-red:GR-15"]').click();
  await expect(detail.getByText(copy)).toBeVisible();
  await expect(detail.getByText('1/5', { exact: true })).toBeVisible();
  // Replay starts from the front, and returns to the selected reverse without
  // re-crediting the opening or changing the inspection side.
  const beforeReplay = await savedState(page);
  await detail.locator('.flip').click();
  const inspected = detail.locator('.sample .holo-card');
  await expect(inspected).not.toHaveClass(/face-visible/);
  const play = detail.getByRole('button', { name: '重看特写', exact: true });
  await play.click();
  const replay = page.getByRole('dialog', { name: '重看特写', exact: true });
  await expect(replay.getByText(/模拟印号\s*1\/5/)).toBeVisible();
  await expect(replay.locator('.holo-card')).toHaveClass(/face-visible/);
  await replay.getByRole('button', { name: '结束特写' }).press('Enter');
  await expect(replay).toHaveCount(0);
  await expect(play).toBeFocused();
  await expect(inspected).not.toHaveClass(/face-visible/);
  await expect(detail.getByText(copy)).toBeVisible();
  const archive = await savedState(page);
  expect(archive).toEqual(beforeReplay);
  expect(archive.openings).toHaveLength(1);
  expect(archive.collection.reduce((n, card) => n + card.count, 0)).toBe(4);
});
