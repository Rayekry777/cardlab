import type { Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, savedState, manualReveal, startPack } from './fixtures';

test('a caught tap opens the moving wrapper even when its compatibility click is lost', async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const stage = await startPack(page);
  await expect(stage).toHaveAttribute('data-entering', 'false');
  const grip = stage.locator('.grab-zone');
  await grip.evaluate((node) =>
    node.addEventListener('click', (event) => event.stopImmediatePropagation(), {
      capture: true,
      once: true,
    }),
  );
  const box = (await grip.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  if (info.project.name === 'mobile') await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await expect(stage.locator('.fan-card .holo-card').first()).toHaveAttribute(
    'aria-disabled',
    'false',
  );
  await expect(stage.locator('.landing-cues i')).toHaveCount(4);
  expect((await savedState(page)).openings).toHaveLength(1);
});

test('the cast shadow narrows with the paper edge and opens again at rest', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const stage = await startPack(page);
  await stage.locator('.grab-zone').press('Enter');
  const card = stage.locator('.fan-card .holo-card').first();
  await expect(card).toHaveAttribute('aria-disabled', 'false');
  const shadow = stage.locator('.table-shadows i span').first();
  await shadow.evaluate((surface) => {
    const monitor = new MutationObserver(() => {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(surface).transform);
      if (matrix.a < 0.45) {
        surface.dataset.narrowed = 'true';
        monitor.disconnect();
      }
    });
    monitor.observe(surface, { attributes: true, attributeFilter: ['style'] });
  });
  await card.press('Enter');
  await expect(shadow).toHaveAttribute('data-narrowed', 'true');
  await expect
    .poll(() =>
      shadow.evaluate((surface) => new DOMMatrixReadOnly(getComputedStyle(surface).transform).a),
    )
    .toBeGreaterThan(0.98);
});

async function seedPack(page: Page, seed: ReturnType<Crypto['randomUUID']>) {
  await page.addInitScript((seed) => {
    const original = crypto.randomUUID.bind(crypto);
    let calls = 0;
    crypto.randomUUID = () => {
      if (++calls !== 2) return original();
      crypto.randomUUID = original;
      return seed;
    };
  }, seed);
  const stage = await startPack(page);
  await stage.locator('.grab-zone').press('Enter');
  await expect(stage.locator('.fan-card .holo-card').first()).toHaveAttribute(
    'aria-disabled',
    'false',
  );
  return stage;
}

test('revealing a landscape card preserves the other three sleeve slots', async ({ page }) => {
  const artIndex = resolve('src/lib/data/nba-local-art.json');
  const photos: { id: string; width?: number; height?: number }[] = existsSync(artIndex)
    ? JSON.parse(readFileSync(artIndex, 'utf8')).cards
    : [];
  test.skip(
    !photos.some((card) => card.id === 'base:15' && (card.width ?? 0) > (card.height ?? 0)),
    'The local landscape front is required for this inspection.',
  );
  await manualReveal(page);
  const stage = await seedPack(page, '1748b5f4-2ad4-451e-b873-000000000000');
  expect((await savedState(page)).table[0].opening.cards[3].id).toBe('base:15');
  const slot = stage.locator('[data-card-index="3"]');
  const card = slot.locator('.holo-card');
  const peers = stage.locator('.fan-card:not([data-card-index="3"])');
  const layout = () =>
    peers.evaluateAll((elements) =>
      elements.map((element) => {
        const style = getComputedStyle(element);
        return ['--fan-x', '--fan-scale', '--shadow-y', '--card-width'].map((property) =>
          style.getPropertyValue(property),
        );
      }),
    );
  const before = await layout();
  await card.press('Enter');
  await expect
    .poll(() => card.evaluate((button) => button.clientWidth / button.clientHeight))
    .toBeGreaterThan(1.3);
  expect(await layout()).toEqual(before);
  await expect(stage.locator('.fan-card .opaque-sleeve')).toHaveCount(3);
});
