import { expect, test as base, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { CollectedCard, Opening } from '../../src/lib/domain/types';

type SavedState = {
  openings: Opening[];
  collection: CollectedCard[];
  table: { productId: string; opening: Opening; opened: boolean }[];
};

export const test = base.extend<{ errorGuard: void }>({
  errorGuard: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await use();
      expect(errors, 'The rendered app must not throw uncaught JavaScript errors').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

export function localPrintAsset(scan: string, kind: 'detail' | 'table' | 'tile'): string {
  const key =
    scan.match(/\/([a-f0-9]{64})\./)?.[1] ??
    createHash('sha256')
      .update(readFileSync('static' + scan))
      .digest('hex');
  const root = '/previews/nba-local/print/';
  const index = 'static' + root + 'index.json';
  const print = existsSync(index) && JSON.parse(readFileSync(index, 'utf8'))[key];
  const file = root + kind + '/' + print + '.webp';
  return existsSync('static' + file) ? file : scan;
}

export async function savedState(page: Page): Promise<SavedState> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('cardlab-v1');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<SavedState>((resolve, reject) => {
        const transaction = db.transaction(['openings', 'collection', 'table'], 'readonly');
        const openings = transaction.objectStore('openings').getAll();
        const collection = transaction.objectStore('collection').getAll();
        const table = transaction.objectStore('table').getAll();
        transaction.oncomplete = () =>
          resolve({
            openings: openings.result,
            collection: collection.result,
            table: table.result,
          });
        transaction.onerror = transaction.onabort = () => reject(transaction.error);
      });
    } finally {
      db.close();
    }
  });
}

/** Explicitly request the all-manual policy for sleeve and gesture tests. */
export async function manualReveal(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('cardlab:show', JSON.stringify({ threshold: 1, override: { base: 1 } }));
  });
}

export async function startPack(page: Page) {
  await page.goto('/');
  return await readyPack(page);
}

/** The home stage is mounted only after its immutable opening has committed. */
export async function readyPack(page: Page) {
  const stage = page.locator('.experience.immersive');
  await expect(stage).toBeVisible();
  await expect(stage.locator('.grab-zone')).toBeEnabled();
  await expect(page.getByRole('region', { name: '开包台', exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );
  return stage;
}

export async function expectNoOverflow(page: Page) {
  const sizes = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect(sizes.document, 'The page must fit the viewport horizontally').toBeLessThanOrEqual(
    sizes.viewport,
  );
  expect(sizes.body, 'The body must fit the viewport horizontally').toBeLessThanOrEqual(
    sizes.viewport,
  );
}
