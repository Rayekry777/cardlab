import { existsSync, readFileSync } from 'node:fs';
import { expect, localPrintAsset, test } from './fixtures';

type Sample = {
  id: string;
  frontUrl?: string;
  thumbnailUrl?: string;
  backUrl?: string;
  backThumbnailUrl?: string;
};
const index = 'src/lib/data/nba-local-art.json';
const sample: Sample | undefined = existsSync(index)
  ? JSON.parse(readFileSync(index, 'utf8')).cards.find((card: Sample) => card.id === 'base:3')
  : undefined;

test('a missing scan falls back to its thumbnail and a missing reverse to a portrait sleeve', async ({
  page,
}) => {
  test.skip(
    !sample?.frontUrl || !sample.thumbnailUrl || !sample.backUrl || !sample.backThumbnailUrl,
    'Local landscape scan with thumbnails required.',
  );
  for (const url of new Set([
    sample!.frontUrl!,
    localPrintAsset(sample!.frontUrl!, 'detail'),
    localPrintAsset(sample!.frontUrl!, 'table'),
    sample!.backUrl!,
    localPrintAsset(sample!.backUrl!, 'detail'),
    localPrintAsset(sample!.backUrl!, 'table'),
    sample!.backThumbnailUrl!,
  ])) {
    await page.route('**' + url, (route) => route.abort());
  }

  await page.goto('/#collection');
  await page.getByRole('searchbox').fill('#3');
  await page.locator('[data-entry="base:3"]').click();
  const card = page.locator('.detail .holo-card');
  const front = card.locator('.card-front img');
  await expect(front).toHaveAttribute('src', sample!.thumbnailUrl!);
  await expect(front).toHaveCSS('opacity', '1');
  expect(await front.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);

  await card.press('Space');
  await expect(card.locator('.opaque-sleeve')).toBeVisible();
  await expect
    .poll(async () => {
      const box = (await card.boundingBox())!;
      return box.width / box.height;
    })
    .toBeCloseTo(5 / 7, 2);

  await card.press('Enter');
  await expect(card).toHaveClass(/face-visible/);
  await expect(card.locator('.card-front img')).toHaveAttribute('src', sample!.thumbnailUrl!);
});

test.describe('high density album', () => {
  test.use({ deviceScaleFactor: 3 });

  test('an unavailable retina thumbnail still shows the regular print thumbnail', async ({
    page,
  }) => {
    test.skip(
      !sample?.frontUrl ||
        !sample.thumbnailUrl ||
        localPrintAsset(sample.frontUrl, 'table') === sample.frontUrl,
      'Local print and both thumbnail sizes required.',
    );
    const highDensity = localPrintAsset(sample!.frontUrl!, 'table');
    const standard = localPrintAsset(sample!.frontUrl!, 'tile');
    await page.route('**' + highDensity, (route) => route.abort());
    const blocked = page.waitForEvent('requestfailed', (request) =>
      request.url().endsWith(highDensity),
    );
    await page.goto('/#collection');
    await page.getByRole('searchbox').fill('#3');
    const thumbnail = page.locator('[data-entry="base:3"] img');
    await blocked;
    await expect(thumbnail).not.toHaveAttribute('srcset');
    await expect(thumbnail).toHaveAttribute(
      'src',
      standard === sample!.frontUrl! ? sample!.thumbnailUrl! : standard,
    );
    await expect
      .poll(() => thumbnail.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
  });
});
