import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect, manualReveal, localPrintAsset, startPack, savedState } from './fixtures';

const localIndex = resolve('src/lib/data/nba-local-art.json');
const localCards: {
  id: string;
  frontUrl?: string;
  thumbnailUrl?: string;
  backUrl?: string;
  backWidth?: number;
  backArt?: { sourceUrl?: string };
}[] = existsSync(localIndex) ? JSON.parse(readFileSync(localIndex, 'utf8')).cards : [];
const flagg = localCards.find((card) => card.id === 'base:251');
const hasFlaggBack = !!flagg?.backUrl;
const flaggBackPreview = flagg?.backUrl && localPrintAsset(flagg.backUrl, 'table');
const hasFlaggBackPreview = flaggBackPreview && flaggBackPreview !== flagg?.backUrl;

test('prism light moves over one registered print and can be disabled', async ({
  page,
  context,
}, info) => {
  const id = 'base-refractor-prism:52';
  test.skip(
    !localCards.some((card) => card.id === id && card.frontUrl),
    'Local Prism scan required.',
  );
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/#collection');
  const room = page.locator('.room');
  await room.getByRole('button', { name: '平行与特卡' }).click();
  await room.getByRole('searchbox').fill('#52');
  await room.locator(`[data-entry="${id}"]`).click();
  const card = page.locator('.detail .holo-card');
  const print = card.locator('.card-front img');
  const layer = card.locator('.foil-field');
  const box = (await card.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const src = await print.getAttribute('src');
  const read = () => layer.evaluate((node) => Number(getComputedStyle(node).opacity));
  const moved = async () => {
    await expect.poll(read).toBeGreaterThan(0.25);
    await expect(print).toHaveAttribute('src', src!);
    await expect(card).toHaveClass(/face-visible/);
  };
  if (info.project.name === 'mobile') {
    const input = await context.newCDPSession(page);
    try {
      await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await input.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: x + box.width * 0.25, y: y - box.height * 0.26 }],
      });
      await moved();
      await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally {
      await input.detach();
    }
  } else {
    await page.mouse.move(x + box.width * 0.37, y - box.height * 0.32);
    await moved();
  }
  await page.getByRole('button', { name: '动态反光' }).click();
  await expect.poll(read).toBe(0);
  await expect(print).toHaveAttribute('src', src!);
  await expect(card.locator('.card-back .foil-field')).toHaveCount(0);
});

test('a slow photo catalogue leaves the sealed pack playable and only credits the finished tear', async ({
  page,
}) => {
  const chunks = JSON.parse(readFileSync('.svelte-kit/output/client/.vite/manifest.json', 'utf8'));
  const path = Object.values<{ name: string; file: string }>(chunks).find(
    (c) => c.name === 'nba-catalog',
  )!.file;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/' + path, async (route) => {
    await gate;
    await route.continue();
  });
  try {
    const stage = await startPack(page);
    await stage.locator('.grab-zone').press('Enter');
    expect((await savedState(page)).openings).toHaveLength(0);
    release();
    await expect(stage.locator('.fan-card .holo-card').first()).toHaveAttribute(
      'aria-disabled',
      'false',
    );
    expect((await savedState(page)).collection.reduce((sum, record) => sum + record.count, 0)).toBe(
      4,
    );
  } finally {
    release();
  }
});

test('the print viewer magnifies the physical back, pans and returns to the same unowned card', async ({
  page,
}) => {
  test.skip(!hasFlaggBack, 'Local Flagg scan required.');
  await page.goto('/#collection');
  await page.getByRole('searchbox').fill('#251');
  await page.locator('[data-entry="base:251"]').click();
  const detail = page.getByRole('dialog', { name: '卡片检视' });
  const light = detail.getByRole('button', { name: '动态反光' });
  await light.click();
  await expect(light).toHaveAttribute('aria-pressed', 'false');
  await expect(detail.locator('.card-front .foil-silver')).toHaveCSS('opacity', '0');
  await detail.getByRole('button', { name: '查看卡背' }).click();
  const magnify = detail.getByRole('link', { name: '放大卡背' });
  await magnify.click();
  const loupe = page.getByRole('dialog', { name: '原图放大检视' });
  const scan = loupe.getByRole('img');
  const print = localPrintAsset(flagg!.backUrl!, 'detail');
  const index = resolve('static/previews/nba-local/masters/index.json');
  if (
    existsSync(index) &&
    Object.values(JSON.parse(readFileSync(index, 'utf8')) as Record<string, { face: string }>).some(
      (r) => r.face === 'base:251/back',
    )
  ) {
    await expect(scan).toHaveAttribute('src', /\/masters\/[a-f0-9]{64}\.webp$/);
    await loupe.getByRole('button', { name: '标准', exact: true }).click();
    await expect(scan).toHaveAttribute('src', print);
  }
  if (print !== flagg!.backUrl) {
    await expect(scan).toHaveAttribute('src', print);
    await expect(scan).toHaveJSProperty('naturalWidth', 1000);
    await loupe.getByRole('button', { name: '查看原图' }).click();
  }
  await expect(scan).toHaveJSProperty('naturalWidth', flagg!.backWidth);
  await expect(scan).toHaveAttribute('src', flagg!.backUrl!);
  await expect.poll(async () => (await scan.boundingBox())?.width ?? 0).toBeGreaterThan(100);
  const fit = (await scan.boundingBox())!;
  await loupe.getByRole('button', { name: '放大一级' }).click();
  await expect.poll(async () => (await scan.boundingBox())!.width).toBeGreaterThan(fit.width * 1.4);
  const before = (await scan.boundingBox())!;
  await page.keyboard.press(
    before.width > (await loupe.boundingBox())!.width ? 'ArrowRight' : 'ArrowDown',
  );
  await expect
    .poll(async () => {
      const after = (await scan.boundingBox())!;
      return Math.max(Math.abs(after.y - before.y), Math.abs(after.x - before.x));
    })
    .toBeGreaterThan(1);
  await page.keyboard.press('0');
  await expect.poll(async () => (await scan.boundingBox())!.width).toBeCloseTo(fit.width, 0);
  await page.keyboard.press('Escape');
  await expect(loupe).toHaveCount(0);
  await expect(magnify).toBeFocused();
  await expect(detail.locator('.holo-card')).not.toHaveClass(/face-visible/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('progressbar')).toHaveAttribute('value', '0');
});

test('a slow large scan keeps the complete thumbnail until the print has decoded', async ({
  page,
}) => {
  test.skip(!flagg?.frontUrl || !flagg.thumbnailUrl, 'Local scan and thumbnail required.');
  let resume!: () => void;
  const paused = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route('**' + localPrintAsset(flagg!.frontUrl!, 'detail'), async (route) => {
    await paused;
    await route.continue();
  });
  try {
    await page.goto('/#collection');
    await page.getByRole('searchbox').fill('#251');
    await page.locator('[data-entry="base:251"]').click();
    const face = page.locator('.detail .shared-uv');
    await expect(face.locator('img').first()).toHaveCSS('opacity', '0');
    expect(await face.evaluate((node) => getComputedStyle(node).backgroundImage)).toContain(
      localPrintAsset(flagg!.frontUrl!, 'tile') === flagg!.frontUrl
        ? flagg!.thumbnailUrl
        : localPrintAsset(flagg!.frontUrl!, 'tile'),
    );
    resume();
    await expect(face.locator('img').first()).toHaveCSS('opacity', '1');
    await expect(face).toHaveCSS('background-image', 'none');
  } finally {
    resume();
  }
});

test('an unowned physical card flips in the gallery without crediting the collection', async ({
  page,
}, info) => {
  test.skip(!hasFlaggBack, 'This inspection uses the locally sourced Flagg scan.');
  await page.goto('/#collection');
  const room = page.getByRole('dialog', { name: '收藏室', exact: true });
  await room.getByRole('searchbox').fill('#251');
  await room.locator('[data-entry="base:251"]').click();
  const detail = page.getByRole('dialog', { name: '卡片检视' });
  const card = detail.locator('.holo-card');
  await expect(card).toHaveClass(/face-visible/);
  if (info.project.name === 'mobile') await card.tap();
  else await card.click();
  await expect(card).not.toHaveClass(/face-visible/);
  const reversePrint = card.locator('.card-back img');
  await expect(reversePrint).toHaveAttribute('src', localPrintAsset(flagg!.backUrl!, 'detail'));
  await expect
    .poll(() => reversePrint.evaluate((node: HTMLImageElement) => node.naturalWidth))
    .toBeGreaterThan(700);
  await expect(detail.getByRole('link', { name: '放大卡背' })).toHaveAttribute(
    'href',
    flagg!.backUrl!,
  );
  await expect(detail.getByRole('link', { name: '实物卡背' })).toHaveAttribute(
    'href',
    flagg!.backArt!.sourceUrl!,
  );
  const reverse = card.locator('.card-back .reverse-foil');
  await expect(reverse).toHaveCount(1);
  await expect(reverse).not.toHaveClass(/sleeve-foil/);
  await expect(reverse).toHaveCSS('mask-image', /cardlab-reverse-foil\.svg/);
  if (info.project.name === 'desktop') {
    await card.hover({ position: { x: 15, y: 40 } });
    await expect
      .poll(() => reverse.evaluate((element) => Number(getComputedStyle(element).opacity)))
      .toBeGreaterThan(0.25);
  }
  await detail.getByRole('button', { name: '动态反光' }).click();
  await expect(reverse).toHaveCSS('opacity', '0');
  await page.keyboard.press('f');
  await expect(card).toHaveClass(/face-visible/);
  await detail.getByRole('button', { name: '关闭检视' }).click();
  await expect(room.getByRole('progressbar')).toHaveAttribute('value', '0');
});

test('dragging only tilts an inspected card and its landscape back fills the viewer', async ({
  page,
  context,
}, info) => {
  test.skip(
    !localCards.some((card) => card.id === 'base:14' && card.backUrl),
    'Local landscape scan required.',
  );
  await page.goto('/#collection');
  const room = page.locator('.room');
  await room.getByRole('searchbox').fill('#14');
  await room.locator('[data-entry="base:14"]').click();
  const card = page.locator('.detail .holo-card');
  const front = (await card.boundingBox())!;
  expect(front.width).toBeLessThan(front.height);
  const x = front.x + front.width / 2,
    y = front.y + front.height / 2;
  if (info.project.name === 'mobile') {
    const input = await context.newCDPSession(page);
    try {
      await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await input.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: x + 32, y }],
      });
      await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally {
      await input.detach();
    }
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 32, y, { steps: 4 });
    await page.mouse.up();
  }
  await expect(card).toHaveClass(/face-visible/);
  await card.press('Space');
  await expect(card).not.toHaveClass(/face-visible/);
  await expect
    .poll(async () => {
      const landscape = (await card.boundingBox())!;
      return landscape.width / landscape.height;
    })
    .toBeCloseTo(700 / 500, 1);
});

test('the Hobby pack conceals every card then shows the matching Flagg scan in the shared inspector', async ({
  page,
}, info) => {
  test.skip(!hasFlaggBack, 'This pack uses the locally sourced Flagg scan.');
  const requests = new Set<string>();
  page.on('request', (request) => {
    if (request.resourceType() === 'image') requests.add(new URL(request.url()).pathname);
  });
  await manualReveal(page);
  // Supply the pack ID and seed at the normal entry point, leaving odds and storage intact.
  await page.addInitScript(() => {
    const nextUUID = crypto.randomUUID.bind(crypto);
    let first = true;
    crypto.randomUUID = () => {
      if (first) {
        first = false;
        return nextUUID();
      }
      crypto.randomUUID = nextUUID;
      return '1748b5f4-2ad4-451e-b873-0000000000fe';
    };
  });
  const stage = await startPack(page);
  expect((await savedState(page)).table[0].opening.cards[1].id).toBe('base:251');
  await stage.locator('.grab-zone').press('Enter');
  const slot = stage.locator('[data-card-index="1"]');
  const real = slot.locator('button.holo-card');
  await expect(real).toHaveAttribute('aria-disabled', 'false');
  await expect(stage.locator('.fan-card .opaque-sleeve')).toHaveCount(4);
  await expect(stage.locator('.fan-card .card-back img')).toHaveCount(0);
  await expect(stage.getByRole('button', { name: /放大查看/ })).toHaveCount(0);
  await expect(stage.locator('.fan-card .face-visible')).toHaveCount(0);
  if (info.project.name === 'mobile') await real.tap();
  else {
    const box = (await real.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }
  await expect(real).toHaveClass(/face-visible/);
  await page.reload();
  await expect(real).toHaveClass(/face-visible/);
  await expect(stage.locator('.fan-card .face-visible')).toHaveCount(1);
  await real.press('Space');
  await expect(real).not.toHaveClass(/face-visible/);
  await expect
    .poll(() =>
      real.locator('.card-back img').evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBeGreaterThan(0);
  if (hasFlaggBackPreview) {
    await expect(real.locator('.card-back img')).toHaveAttribute('src', flaggBackPreview!);
    expect(requests).not.toContain(flagg!.backUrl);
  }
  await slot.getByRole('button', { name: /放大查看/ }).press('Enter');
  const viewer = page.getByRole('dialog', { name: '卡片检视' });
  await expect(viewer).toBeVisible();
  await expect(viewer.locator('.holo-card')).not.toHaveClass(/face-visible/);
  await expect(viewer.locator('.card-back img')).toHaveAttribute(
    'src',
    localPrintAsset(flagg!.backUrl!, 'detail'),
  );
  await viewer.getByRole('button', { name: '关闭检视' }).click();
  await expect(viewer).toHaveCount(0);
  await expect(real).not.toHaveClass(/face-visible/);
  expect((await savedState(page)).collection.reduce((total, card) => total + card.count, 0)).toBe(
    4,
  );
});

for (const [number, wideBack] of [
  [144, true],
  [141, false],
] as const) {
  test(`landscape #${number} stays registered in the viewer and after a flip`, async ({ page }) => {
    const id = 'base:' + number;
    test.skip(
      !localCards.some((c) => c.id === id && c.frontUrl && c.backUrl),
      'Local front and back scans required.',
    );
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#collection');
    await page.getByRole('searchbox').fill('#' + number);
    await page.locator(`[data-entry="${id}"]`).click();
    const detail = page.getByRole('dialog', { name: '卡片检视' });
    const print = detail.locator('.holo-card');
    const aspect = (target: typeof print) =>
      target.evaluate((el) => el.clientWidth / el.clientHeight);
    const expectFront = async () => {
      await expect(print).toHaveClass(/face-visible/);
      await expect.poll(() => aspect(print)).toBeCloseTo(7 / 5, 1);
      await expect(print.locator('.foil-field')).toHaveCSS('mask-size', '100% 100%');
      await expect(print.locator('.foil-field')).not.toHaveCSS('mask-image', 'none');
    };
    await expectFront();
    await detail.getByRole('link', { name: '放大正面' }).click();
    const loupe = page.getByRole('dialog', { name: '原图放大检视' });
    const enlarged = loupe.locator('.composition .holo-card');
    await expect.poll(() => aspect(enlarged)).toBeCloseTo(7 / 5, 1);
    // Wait for the loupe's ResizeObserver to fit the print before measuring zoom.
    const fit = await loupe
      .locator('.viewport')
      .evaluate((el) => Math.min(el.clientWidth, (el.clientHeight * 7) / 5));
    const zoom = async () => (await enlarged.evaluate((el) => el.clientWidth)) / fit;
    await expect.poll(zoom).toBeCloseTo(1, 1);
    await loupe.getByRole('button', { name: '放大一级' }).click();
    await expect.poll(zoom).toBeCloseTo(1.5, 1);
    await expect.poll(() => aspect(enlarged)).toBeCloseTo(7 / 5, 1);
    await page.keyboard.press('Escape');
    await detail.getByRole('button', { name: '查看卡背' }).click();
    await expect(print).not.toHaveClass(/face-visible/);
    await expect.poll(() => aspect(print)).toBeCloseTo(wideBack ? 7 / 5 : 5 / 7, 1);
    await expect(print.locator('.card-back .foil-field')).toHaveCount(0);
    await detail.getByRole('button', { name: '查看正面' }).click();
    await expectFront();
  });
}
