import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { generateOpening } from '../../src/lib/domain';
import { cardInstanceAt } from '../../src/lib/card-instances';
import { createHobbyOpening } from '../../src/lib/hobby';
import {
  clearCollection,
  commitOpening,
  exportArchive,
  flipTableCard,
  importArchive,
  loadCardInstances,
  loadCollection,
  loadOpenings,
  openTablePack,
  prepareTablePack,
} from '../../src/lib/storage';
import { demoDataset } from './fixtures';

const opening = (id: string) =>
  generateOpening(demoDataset(), {
    seed: id,
    id,
    createdAt: '2026-11-18T00:00:00Z',
  });

beforeEach(async () => {
  await clearCollection();
});

function idbResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

describe('atomic browser collection', () => {
  it('upgrades a v2 already-open table without replaying the tear or its collection counts', async () => {
    const prior = opening('v2-table');
    await commitOpening(prior);
    const holdings = await loadCollection();
    await idbResult(indexedDB.deleteDatabase('cardlab-v1'));
    const legacy = indexedDB.open('cardlab-v1', 2);
    legacy.onupgradeneeded = () => {
      const collection = legacy.result.createObjectStore('collection', { keyPath: 'key' });
      for (const row of holdings) collection.put(row);
      legacy.result.createObjectStore('openings', { keyPath: 'id' }).put(prior);
      legacy.result.createObjectStore('table', { keyPath: 'productId' }).put({
        productId: prior.productId,
        opening: prior,
        opened: true,
      });
    };
    (await idbResult(legacy)).close();
    const restored = await prepareTablePack(prior.productId, () => {
      throw new Error('unexpected draw');
    });
    expect(restored.cardFaces).toEqual(['front', 'front', 'front', 'front']);
    await flipTableCard(prior.productId, prior.id, 3);
    expect(await openTablePack(prior.productId, prior.id)).toEqual([
      'front',
      'front',
      'front',
      'back',
    ]);
    expect(await loadOpenings()).toEqual([prior]);
    expect(await loadCollection()).toEqual(holdings);
    for (const [index, card] of prior.cards.entries()) {
      const copies = await loadCardInstances(prior.productId, card.id, prior.mode);
      expect(copies).toContainEqual(cardInstanceAt(prior, index));
    }
  });

  it('indexes distinct copies only at tear and reconstructs identical numbers on a v1 archive merge', async () => {
    const goldPack = (id: string) => createHobbyOpening({ id, seed: 'audit-951' });
    const first = goldPack('a');
    const gold = first.cards[1];
    const copies = () => loadCardInstances(first.productId, gold.id);
    await prepareTablePack(first.productId, () => first);
    expect(await copies()).toEqual([]);
    await Promise.all([
      openTablePack(first.productId, first.id),
      openTablePack(first.productId, first.id),
    ]);
    const firstCopy = cardInstanceAt(first, 1);
    expect(await copies()).toEqual([firstCopy]);
    await flipTableCard(first.productId, first.id, 1);
    expect(await copies()).toEqual([firstCopy]);
    await commitOpening(goldPack('b'));
    const originalCopies = await copies();
    expect(originalCopies).toHaveLength(2);
    expect(new Set(originalCopies.map((copy) => copy.collectionNumber)).size).toBe(2);
    expect(originalCopies[0].serial).toEqual(originalCopies[1].serial);
    const archive = await exportArchive();
    expect(JSON.parse(archive).schemaVersion).toBe(1);
    expect(archive).not.toContain('collectionNumber');
    await clearCollection();
    expect(await copies()).toEqual([]);
    await Promise.all([importArchive(archive), importArchive(archive)]);
    expect(await copies()).toEqual(originalCopies);
    expect((await loadCollection()).find((h) => h.card.id === gold.id)?.count).toBe(2);
  });

  it('freezes one sealed result across concurrent visits and never collects it early', async () => {
    let draws = 0;
    const draw = () => opening(`sealed-${++draws}`);
    const product = demoDataset().product.id;
    const first = await Promise.all([
      prepareTablePack(product, draw),
      prepareTablePack(product, draw),
    ]);
    expect(draws).toBe(1);
    expect(first[0]).toEqual(first[1]);
    expect(first[0].opened).toBe(false);
    expect(await prepareTablePack(product, draw, first[0].opening.id)).toEqual(first[0]);
    expect(await loadOpenings()).toEqual([]);
    expect(await loadCollection()).toEqual([]);
    expect(JSON.parse(await exportArchive()).openings).toEqual([]);
    await expect(flipTableCard(product, first[0].opening.id, 0)).rejects.toThrow(/卡位/);
  });

  it('collects only on tear, restores the spread and advances concurrent next requests once', async () => {
    let draws = 0;
    const draw = () => opening(`pack-${++draws}`);
    const product = demoDataset().product.id;
    const { opening: first } = await prepareTablePack(product, draw);
    await Promise.all([openTablePack(product, first.id), openTablePack(product, first.id)]);
    expect(await prepareTablePack(product, draw)).toEqual({
      productId: product,
      opening: first,
      opened: true,
      cardFaces: ['unseen', 'unseen', 'unseen', 'unseen'],
    });
    expect(await loadOpenings()).toEqual([first]);
    expect((await loadCollection()).reduce((sum, item) => sum + item.count, 0)).toBe(4);
    expect((await prepareTablePack(product, draw, first.id)).opening.id).toBe(first.id);
    await expect(flipTableCard(product, first.id, 4)).rejects.toThrow(/卡位/);
    await Promise.all([flipTableCard(product, first.id, 2), flipTableCard(product, first.id, 0)]);
    expect((await prepareTablePack(product, draw)).cardFaces).toEqual([
      'front',
      'unseen',
      'front',
      'unseen',
    ]);
    await flipTableCard(product, first.id, 2);
    await flipTableCard(product, first.id, 1);
    await flipTableCard(product, first.id, 3);
    expect((await prepareTablePack(product, draw)).cardFaces).toEqual([
      'front',
      'front',
      'back',
      'front',
    ]);
    const next = await Promise.all([
      prepareTablePack(product, draw, first.id),
      prepareTablePack(product, draw, first.id),
    ]);
    expect(draws).toBe(2);
    expect(next[0]).toEqual(next[1]);
    expect(next[0].opened).toBe(false);
    await expect(flipTableCard(product, first.id, 0)).rejects.toThrow(/卡位/);
    await expect(openTablePack(product, first.id)).rejects.toThrow(/开包台已更新/);
    expect(await loadOpenings()).toEqual([first]);
    expect((await loadCollection()).reduce((sum, item) => sum + item.count, 0)).toBe(4);
  });

  it('preserves legacy holdings and rolls back a conflicting tear without opening the new pack', async () => {
    const prior = opening('collision');
    await commitOpening(prior);
    const other = demoDataset();
    other.product.id = 'new-product';
    const conflict = generateOpening(other, { id: prior.id, seed: 'different' });
    const prepared = await prepareTablePack(other.product.id, () => conflict);
    await expect(openTablePack(other.product.id, conflict.id)).rejects.toThrow(/ID/);
    expect(await prepareTablePack(other.product.id, () => conflict)).toEqual(prepared);
    expect(await loadOpenings()).toEqual([prior]);
    expect((await loadCollection()).every((item) => item.productId === prior.productId)).toBe(true);
  });

  it('restores an imported matching pack as opened and rejects an archive that conflicts with the table', async () => {
    const product = demoDataset().product.id;
    const current = await prepareTablePack(product, () => opening('active'));
    const conflict = generateOpening(demoDataset(), { id: 'active', seed: 'different' });
    await expect(
      importArchive(JSON.stringify({ schemaVersion: 1, openings: [conflict] })),
    ).rejects.toThrow(/冲突/);
    expect(await loadOpenings()).toEqual([]);
    expect(await prepareTablePack(product, () => opening('unused'))).toEqual(current);
    await importArchive(JSON.stringify({ schemaVersion: 1, openings: [current.opening] }));
    const restored = await prepareTablePack(product, () => opening('unused'));
    expect(restored.opened).toBe(true);
    expect(restored.cardFaces).toEqual(['front', 'front', 'front', 'front']);
    expect(await flipTableCard(product, current.opening.id, 3)).toEqual([
      'front',
      'front',
      'front',
      'back',
    ]);
    await openTablePack(product, current.opening.id);
    expect((await loadCollection()).reduce((sum, item) => sum + item.count, 0)).toBe(4);
  });

  it('commits concurrent retries exactly once, including duplicate cards in the same pack', async () => {
    const result = opening('concurrent');
    const committed = await Promise.all([
      commitOpening(result),
      commitOpening(structuredClone(result)),
    ]);
    expect(committed.filter(Boolean)).toHaveLength(1);
    expect(await loadOpenings()).toHaveLength(1);
    expect((await loadCollection()).reduce((sum, item) => sum + item.count, 0)).toBe(4);
    expect((await loadOpenings())[0].datasetSnapshot).toEqual(result.datasetSnapshot);
  });

  it('rejects reused IDs with different content without changing counts', async () => {
    const first = opening('same-id');
    await commitOpening(first);
    const conflict = generateOpening(demoDataset(), { id: 'same-id', seed: 'different' });
    await expect(commitOpening(conflict)).rejects.toThrow(/ID/);
    expect(await loadOpenings()).toHaveLength(1);
    expect((await loadCollection()).reduce((sum, item) => sum + item.count, 0)).toBe(4);
  });

  it('round-trips full version snapshots and idempotently merges archives', async () => {
    await commitOpening(opening('first'));
    await commitOpening(opening('second'));
    const archive = await exportArchive();
    await clearCollection();
    expect(await loadOpenings()).toEqual([]);
    expect(await importArchive(archive)).toEqual({ imported: 2, skipped: 0 });
    expect(await importArchive(archive)).toEqual({ imported: 0, skipped: 2 });
    expect((await loadCollection()).reduce((sum, item) => sum + item.count, 0)).toBe(8);
    expect((await loadOpenings())[0].datasetSnapshot.version).toBe('demo-1');
  });

  it('validates an entire archive before importing any item', async () => {
    const good = opening('good');
    const corrupt = opening('corrupt');
    corrupt.cards[0].name = 'tampered';
    const text = JSON.stringify({ schemaVersion: 1, openings: [good, corrupt] });
    await expect(importArchive(text)).rejects.toThrow(/不一致/);
    expect(await loadOpenings()).toEqual([]);
    expect(await loadCollection()).toEqual([]);
  });

  it('rejects an archive collision atomically after checking existing local data', async () => {
    await commitOpening(opening('local'));
    const conflicting = generateOpening(demoDataset(), { id: 'local', seed: 'other' });
    await expect(
      importArchive(JSON.stringify({ schemaVersion: 1, openings: [opening('new'), conflicting] })),
    ).rejects.toThrow(/冲突/);
    expect((await loadOpenings()).map((item) => item.id)).toEqual(['local']);
  });

  it('separates product, variant, mode, and dataset version counts', async () => {
    const first = opening('first');
    const next = demoDataset();
    next.version = 'demo-2';
    await commitOpening(first);
    await commitOpening(generateOpening(next, { id: 'second', seed: 'second' }));
    expect(new Set((await loadCollection()).map((item) => item.datasetVersion))).toEqual(
      new Set(['demo-1', 'demo-2']),
    );
    expect((await loadCollection()).reduce((sum, item) => sum + item.count, 0)).toBe(8);
  });

  it('rejects external media in an imported archive before writing any records', async () => {
    const dataset = demoDataset();
    dataset.materials[0].textureUrl = 'https://tracking.invalid/pixel.png';
    const external = generateOpening(dataset, { id: 'privacy', seed: 'privacy' });
    await expect(
      importArchive(JSON.stringify({ schemaVersion: 1, openings: [external] })),
    ).rejects.toThrow(/本站路径/);
    expect(await loadOpenings()).toEqual([]);
  });
});
