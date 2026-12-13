import {
  test,
  expect,
  localPrintAsset,
  manualReveal,
  startPack,
  readyPack,
  savedState,
  expectNoOverflow,
} from './fixtures';

test('a sealed pack is stable, the quiet home persists sound, and browsing earns nothing', async ({
  page,
}) => {
  const stage = await startPack(page);
  const original = await savedState(page);
  expect(original.openings).toHaveLength(0);
  expect(original.collection).toHaveLength(0);
  expect(original.table).toHaveLength(1);
  expect(original.table[0].opened).toBe(false);
  expect(original.table[0].opening.cards).toHaveLength(4);
  await expect(page.getByRole('button', { name: '再开一包' })).toHaveCount(0);
  await page.getByRole('button', { name: '关闭音效' }).click();
  await page.reload();
  await readyPack(page);
  await expect(page.getByRole('button', { name: '开启音效' })).toBeVisible();
  await page.getByRole('button', { name: '收藏室', exact: true }).click();
  const room = page.getByRole('dialog', { name: '收藏室', exact: true });
  await expect(room).toBeVisible();
  await expect(room.getByRole('progressbar')).toHaveAttribute('max', '299');
  await expect(room.getByRole('progressbar')).toHaveAttribute('value', '0');
  await room.getByRole('button', { name: '基础卡', exact: true }).click();
  await expect(room.getByText('299 款卡片')).toBeVisible();
  await room.getByRole('searchbox').fill('Pascal');
  await room.locator('[data-entry="base:1"]').click();
  const detail = page.getByRole('dialog', { name: '卡片检视' });
  await expect(detail.getByRole('heading', { name: 'Pascal Siakam' })).toBeVisible();
  await page.keyboard.press('Escape');
  await room.getByRole('searchbox').fill('#226');
  await expect(room.locator('[data-entry]')).toHaveCount(0);
  await room.getByRole('button', { name: '返回开包' }).click();
  await expect(stage.locator('.grab-zone')).toBeEnabled();
  expect(await savedState(page)).toEqual(original);
});

test('a real landscape preview loads as a thumbnail then opens an inspection render with its original retained', async ({
  page,
}) => {
  const requested: string[] = [];
  page.on('request', (req) => {
    if (req.resourceType() === 'image') requested.push(new URL(req.url()).pathname);
  });
  await page.goto('/#collection');
  const room = page.getByRole('dialog', { name: '收藏室', exact: true });
  await room.getByRole('button', { name: '有卡图', exact: true }).click();
  await room.getByRole('searchbox').fill('H-13');
  const tile = room.locator('[data-entry="helix-superfractor:H-13"]');
  await expect(tile).toBeVisible();
  const fullPath = '/previews/topps-2025-26/vj-edgecombe-helix-superfractor.jpg';
  const tileAsset = localPrintAsset(fullPath, 'tile');
  const inspection = localPrintAsset(fullPath, 'detail');
  await expect(tile.locator('img')).toHaveJSProperty(
    'naturalWidth',
    tileAsset === fullPath ? 240 : 350,
  );
  expect(requested).not.toContain(fullPath);
  expect(requested).not.toContain(inspection);
  await tile.click();
  const detail = page.getByRole('dialog', { name: '卡片检视' });
  const art = detail.locator('.card-front img').first();
  await expect(detail.getByRole('link', { name: 'Topps 宣传图' })).toHaveAttribute(
    'href',
    /25tpchrBKbls\.pdf#page=\d+/,
  );
  await expect(art).toHaveAttribute('src', inspection);
  await expect(detail.getByRole('link', { name: '放大正面' })).toHaveAttribute('href', fullPath);
  await expect(art).toHaveJSProperty('naturalWidth', inspection === fullPath ? 713 : 1400);
  const face = detail.locator('.holo-card');
  const box = (await face.boundingBox())!;
  expect(box.width / box.height).toBeCloseTo(713 / 509, 1);
  await face.hover({ position: { x: 15, y: 15 } });
  await expect(face).toHaveClass(/active/);
  await expectNoOverflow(page);
  await detail.getByRole('button', { name: '关闭检视' }).click();
  await room.getByRole('button', { name: '返回开包' }).click();
  await readyPack(page);
  expect((await savedState(page)).collection).toHaveLength(0);
});

test('turns cards independently, restores unseen and turned-back slots, and credits the tear only once', async ({
  page,
}) => {
  await manualReveal(page);
  const stage = await startPack(page);
  const sealed = (await savedState(page)).table[0].opening;
  await stage.locator('.grab-zone').press('Enter');
  const next = page.getByRole('button', { name: '再开一包', exact: true });
  const cards = stage.locator('.fan-card > button');
  await expect(cards).toHaveCount(4);
  await expect(cards.last()).toBeFocused();
  await expect(stage.locator('.face-visible')).toHaveCount(0);
  await expect(next).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await expect(cards.nth(2)).toBeFocused();
  await page.keyboard.press('Space');
  await expect(cards.nth(2)).toHaveClass(/face-visible/);
  await page.keyboard.press('Enter');
  await expect(cards.nth(2)).toHaveAccessibleName(/翻回正面/);
  const state = await savedState(page);
  expect(state.openings).toEqual([sealed]);
  expect(state.collection.reduce((n, c) => n + c.count, 0)).toBe(4);
  await page.getByRole('button', { name: '收藏室', exact: true }).click();
  const room = page.getByRole('dialog', { name: '收藏室', exact: true });
  // Only the turned slot is visible in the album. All four remain in the ledger.
  const n = Number(sealed.cards[2].variantId === 'base');
  await expect(room.getByRole('progressbar')).toHaveAttribute('value', String(n));
  await page.goBack();
  await expect(cards.nth(2)).toHaveAccessibleName(/翻回正面/);
  await page.reload();
  await expect(cards.nth(2)).toHaveAccessibleName(/翻回正面/);
  await expect(stage.getByRole('button', { name: /翻开第/ })).toHaveCount(3);
  await expect(next).toHaveCount(0);
  expect(await savedState(page)).toEqual(state);
  for (const i of [3, 0, 1]) {
    await cards.nth(i).press('Enter');
    await expect(cards.nth(i)).toHaveClass(/face-visible/);
  }
  await expect(next).toBeEnabled();
  await cards.nth(0).press('Enter');
  await expect(cards.nth(0)).toHaveAccessibleName(/翻回正面/);
  await page.reload();
  await expect(next).toBeEnabled();
  await expect(stage.locator('.face-visible')).toHaveCount(2);
  await next.dblclick();
  await readyPack(page);
  const updated = await savedState(page);
  expect(updated.table[0].opening.id).not.toBe(sealed.id);
  expect(updated.table[0].opened).toBe(false);
  expect(updated.openings).toEqual(state.openings);
  expect(updated.collection).toEqual(state.collection);
});

test('a partial tear can be released, browsed away from and continued', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Mouse gesture');
  await manualReveal(page);
  const stage = await startPack(page);
  const seal = stage.locator('.grab-zone');
  await expect(stage).toHaveAttribute('data-entering', 'false');
  const box = (await seal.boundingBox())!;
  const x = box.x + box.width * 0.12,
    y = box.y + box.height * 0.16;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + box.width * 0.24, y - 6, { steps: 14 });
  await page.mouse.up();
  await expect(stage.locator('.pouch-front')).toHaveCSS('clip-path', /^polygon\(/);
  await expect(seal).toBeVisible();
  await expect(stage.locator('.fan-card')).toHaveCount(0);
  await page.getByRole('button', { name: '收藏室', exact: true }).click();
  await page.getByRole('button', { name: '返回开包' }).click();
  await expect(stage.locator('.pouch-front')).toHaveCSS('clip-path', /^polygon\(/);
  expect((await savedState(page)).openings).toHaveLength(0);
  await page.mouse.move(x + box.width * 0.24, y - 6);
  await page.mouse.down();
  await page.mouse.move(x + box.width * 0.9, y - 15, { steps: 20 });
  await page.mouse.up();
  const first = stage.locator('.fan-card > button').first();
  await expect(first).toBeEnabled();
  await expect(stage.locator('.fan-card > .face-visible')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '再开一包', exact: true })).toHaveCount(0);
  const cardBox = (await first.boundingBox())!;
  const centerX = cardBox.x + cardBox.width / 2,
    centerY = cardBox.y + cardBox.height / 2;
  await page.mouse.move(centerX, centerY);
  await page.mouse.down();
  await page.mouse.move(centerX + 24, centerY + 14, { steps: 5 });
  await page.mouse.up();
  await expect(first).not.toHaveClass(/face-visible/);
  await page.mouse.click(centerX, centerY);
  await expect(first).toHaveClass(/face-visible/);
  await expectNoOverflow(page);
});

test('touch tearing with reduced motion gives a two-by-two hand', async ({
  page,
  context,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'Touch gesture');
  await manualReveal(page);
  const stage = await startPack(page);
  await expect(stage).toHaveClass(/reduced/);
  const box = (await stage.locator('.grab-zone').boundingBox())!;
  const x = box.x + box.width * 0.87,
    y = box.y + box.height * 0.16;
  const session = await context.newCDPSession(page);
  const point = (px: number, py: number) => [
    { x: px, y: py, id: 1, radiusX: 4, radiusY: 4, force: 1 },
  ];
  try {
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: point(x, y),
    });
    for (let s = 1; s <= 18; s++)
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: point(x - (box.width * 0.78 * s) / 18, y - s),
      });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await session.detach();
  }
  await expect(page.getByRole('button', { name: '再开一包', exact: true })).toHaveCount(0);
  const fan = stage.locator('.fan-card > button');
  await expect(fan).toHaveCount(4);
  await expect(stage.locator('.fan-card > .face-visible')).toHaveCount(0);
  const centers = await fan.evaluateAll((cards) =>
    cards.map((c) => {
      const b = c.getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    }),
  );
  const rows = [...centers].sort((a, b) => a.y - b.y);
  expect(rows[2].y - rows[1].y).toBeGreaterThan(45);
  expect(Math.abs(rows[0].x - rows[1].x)).toBeGreaterThan(45);
  expect(Math.abs(rows[2].x - rows[3].x)).toBeGreaterThan(45);
  const touch = await context.newCDPSession(page);
  const center = centers[2];
  try {
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: point(center.x, center.y),
    });
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: point(center.x + 26, center.y),
    });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await touch.detach();
  }
  await expect(stage.locator('.fan-card > .face-visible')).toHaveCount(0);
  for (const i of [2, 0, 1, 3]) {
    await fan.nth(i).tap();
    await expect(fan.nth(i)).toHaveClass(/face-visible/);
  }
  await expect(page.getByRole('button', { name: '再开一包', exact: true })).toBeEnabled();
  await expectNoOverflow(page);
});
