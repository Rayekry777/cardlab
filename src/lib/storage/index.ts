import { generateOpening } from '../domain';
import { cardInstanceAt, type CardInstance } from '../card-instances';
import type {
  CardFaceState,
  CollectedCard,
  CollectionArchive,
  ImportResult,
  Opening,
  OpeningMode,
} from '../domain';

const DATABASE = 'cardlab-v1';
const STORES = ['openings', 'collection', 'instances'];
let database: Promise<IDBDatabase> | undefined;

interface TableRecord {
  productId: string;
  opening: Opening;
  opened: boolean;
}

export interface TablePack extends TableRecord {
  cardFaces: CardFaceState[];
}

interface TableFaces {
  productId: string;
  openingId: string;
  cardFaces: CardFaceState[];
}

function initialFaces(current: TableRecord, state: CardFaceState): TableFaces {
  return {
    productId: current.productId,
    openingId: current.opening.id,
    cardFaces: current.opening.cards.map(() => state),
  };
}

function restoreFaces(
  store: IDBObjectStore,
  current: TableRecord,
  saved?: TableFaces,
): CardFaceState[] {
  if (saved?.openingId === current.opening.id) return saved.cardFaces;
  // Older releases displayed all four fronts on tear.
  const progress = initialFaces(current, current.opened ? 'front' : 'unseen');
  if (current.opened) store.put(progress);
  return progress.cardFaces;
}

function indexInstances(store: IDBObjectStore, opening: Opening): void {
  opening.cards.forEach((_, slot) => store.add(cardInstanceAt(opening, slot)));
}

export function openDatabase(): Promise<IDBDatabase> {
  if (!globalThis.indexedDB) return Promise.reject(new Error('当前浏览器不支持 IndexedDB。'));
  if (!database)
    database = new Promise((resolve, reject) => {
      let blocked = false;
      const request = indexedDB.open(DATABASE, 5);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('studio')) db.createObjectStore('studio');
        if (!db.objectStoreNames.contains('openings'))
          db.createObjectStore('openings', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('collection'))
          db.createObjectStore('collection', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('table'))
          db.createObjectStore('table', { keyPath: 'productId' });
        if (!db.objectStoreNames.contains('tableFaces'))
          db.createObjectStore('tableFaces', { keyPath: 'productId' });
        if (!db.objectStoreNames.contains('instances')) {
          const instances = db.createObjectStore('instances', { keyPath: 'id' });
          instances.createIndex('edition', ['productId', 'mode', 'cardId']);
          const cursor = request.transaction!.objectStore('openings').openCursor();
          cursor.onsuccess = () => {
            const record = cursor.result;
            if (!record) return;
            indexInstances(instances, record.value as Opening);
            record.continue();
          };
        }
      };
      request.onsuccess = () => {
        if (blocked) {
          request.result.close();
          return;
        }
        request.result.onversionchange = () => {
          request.result.close();
          database = undefined;
        };
        resolve(request.result);
      };
      request.onerror = () => {
        database = undefined;
        reject(request.error ?? new Error('无法打开本地收藏。'));
      };
      request.onblocked = () => {
        blocked = true;
        database = undefined;
        reject(new Error('收藏数据库被其他标签页占用，请关闭旧标签页后重试。'));
      };
    });
  return database;
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'undefined';
}

/** Replaying verifies that imported snapshots agree with their frozen rule set. */
function validateOpening(value: unknown): asserts value is Opening {
  if (!value || typeof value !== 'object') throw new Error('开包记录必须是对象。');
  const opening = value as Opening;
  if (
    typeof opening.id !== 'string' ||
    !opening.id.trim() ||
    typeof opening.seed !== 'string' ||
    !opening.seed.trim() ||
    typeof opening.createdAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(opening.createdAt) ||
    !Number.isFinite(Date.parse(opening.createdAt)) ||
    !['demo', 'real'].includes(opening.mode) ||
    !Array.isArray(opening.cards)
  )
    throw new Error('开包记录字段无效。');
  const replay = generateOpening(opening.datasetSnapshot, {
    seed: opening.seed,
    id: opening.id,
    mode: opening.mode,
    createdAt: opening.createdAt,
  });
  if (
    opening.productId !== replay.productId ||
    opening.datasetVersion !== replay.datasetVersion ||
    opening.modelVersion !== replay.modelVersion ||
    stable(opening.cards) !== stable(replay.cards)
  )
    throw new Error('开包记录与商品、数据版本或抽取结果不一致。');
}

/** Imported archives can reference bundled media, never tracking URLs on other hosts. */
function validateImportedMedia(opening: Opening): void {
  const dataset = opening.datasetSnapshot;
  const urls = [
    ...dataset.imageAssets.map((asset) => asset.url),
    ...dataset.cards.flatMap((card) => [card.imageUrl, card.backImageUrl]),
    ...dataset.materials.flatMap((material) => [material.maskUrl, material.textureUrl]),
  ];
  if (
    urls.some(
      (url) =>
        url !== undefined &&
        (!url.startsWith('/') || url.startsWith('//') || /[\\\u0000-\u0020\u007f]/.test(url)),
    )
  )
    throw new Error('存档素材必须使用本站路径，不能包含外站或不安全链接。');
}

function collectionKey(opening: Opening, card: Opening['cards'][number]): string {
  return JSON.stringify([
    opening.mode,
    opening.productId,
    opening.datasetVersion,
    card.id,
    card.variantId,
  ]);
}

function addToCollection(collection: Map<string, CollectedCard>, opening: Opening): void {
  for (const card of opening.cards) {
    if (card.identityUnlisted) continue;
    const key = collectionKey(opening, card);
    const old = collection.get(key);
    if (old) {
      old.count++;
      if (Date.parse(opening.createdAt) < Date.parse(old.firstOpenedAt))
        old.firstOpenedAt = opening.createdAt;
      if (Date.parse(opening.createdAt) > Date.parse(old.lastOpenedAt))
        old.lastOpenedAt = opening.createdAt;
    } else
      collection.set(key, {
        key,
        mode: opening.mode,
        productId: opening.productId,
        datasetVersion: opening.datasetVersion,
        card: structuredClone(card),
        count: 1,
        firstOpenedAt: opening.createdAt,
        lastOpenedAt: opening.createdAt,
      });
  }
}

async function readAll<T>(name: string): Promise<T[]> {
  if (!globalThis.indexedDB) return [];
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(name, 'readonly');
    const request = transaction.objectStore(name).getAll();
    transaction.oncomplete = () => resolve(request.result as T[]);
    transaction.onerror = transaction.onabort = () =>
      reject(transaction.error ?? new Error('读取收藏失败。'));
  });
}

export async function loadCollection(): Promise<CollectedCard[]> {
  return (await readAll<CollectedCard>('collection')).sort(
    (a, b) => Date.parse(b.lastOpenedAt) - Date.parse(a.lastOpenedAt),
  );
}

/** Keep the accounting ledger intact while withholding identities still in opaque sleeves. */
export async function revealedCollection(): Promise<CollectedCard[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const t = db.transaction(['table', 'tableFaces', 'collection']);
    const desks = t.objectStore('table').getAll(),
      progress = t.objectStore('tableFaces').getAll(),
      rows = t.objectStore('collection').getAll();
    t.onabort = () => reject(t.error);
    t.oncomplete = () => {
      const pending = new Map<string, number>();
      for (const table of desks.result as TableRecord[]) {
        if (!table.opened) continue;
        const faces = (progress.result as TableFaces[]).find(
          (p) => p.openingId === table.opening.id,
        )?.cardFaces;
        if (!faces) continue;
        table.opening.cards.forEach((card, i) => {
          if (faces[i] !== 'unseen') return;
          const key = collectionKey(table.opening, card);
          pending.set(key, (pending.get(key) ?? 0) + 1);
        });
      }
      resolve(
        (rows.result as CollectedCard[])
          .map((row) => ({ ...row, count: row.count - (pending.get(row.key) ?? 0) }))
          .filter((row) => row.count > 0)
          .sort((a, b) => Date.parse(b.lastOpenedAt) - Date.parse(a.lastOpenedAt)),
      );
    };
  });
}
export async function loadOpenings(): Promise<Opening[]> {
  return (await readAll<Opening>('openings')).sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
}

/** Indexed lookup for one edition across releases, including multiple copies in one pack. */
export async function loadCardInstances(
  productId: string,
  cardId: string,
  mode: OpeningMode = 'real',
  revealedOnly = false,
): Promise<CardInstance[]> {
  if (!globalThis.indexedDB) return [];
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['instances', 'tableFaces'], 'readonly');
    const progress = revealedOnly
      ? transaction.objectStore('tableFaces').get(productId)
      : undefined;
    const request = transaction
      .objectStore('instances')
      .index('edition')
      .getAll([productId, mode, cardId]);
    transaction.oncomplete = () => {
      const copies = (request.result as CardInstance[]).filter(
        (c) =>
          c.openingId !== progress?.result?.openingId ||
          progress?.result?.cardFaces[c.slotIndex] !== 'unseen',
      );
      copies.sort(
        (a, b) =>
          Date.parse(b.openedAt) - Date.parse(a.openedAt) ||
          a.openingId.localeCompare(b.openingId) ||
          a.slotIndex - b.slotIndex,
      );
      resolve(copies);
    };
    transaction.onerror = transaction.onabort = () =>
      reject(transaction.error ?? new Error('读取藏品编号失败。'));
  });
}

/** Hold a product's single pack across tabs. A stale "next pack" returns the winner. */
export async function prepareTablePack(
  productId: string,
  draw: () => Opening,
  afterOpenedId?: string,
): Promise<TablePack> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['table', 'tableFaces'], 'readwrite');
    const table = transaction.objectStore('table');
    const faces = transaction.objectStore('tableFaces');
    let result: TablePack;
    let failure: unknown;
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = transaction.onabort = () =>
      reject(failure ?? transaction.error ?? new Error('保存当前卡包失败。'));
    const record = table.get(productId);
    const saved = faces.get(productId);
    saved.onsuccess = () => {
      const current: TableRecord | undefined = record.result;
      if (current) {
        const cardFaces = restoreFaces(faces, current, saved.result);
        if (
          !current.opened ||
          current.opening.id !== afterOpenedId ||
          cardFaces.includes('unseen')
        ) {
          result = { ...current, cardFaces };
          return;
        }
      }
      try {
        const opening = draw();
        if (opening.productId !== productId || opening.id === afterOpenedId)
          throw new Error('新卡包与当前产品或记录不匹配。');
        validateOpening(opening);
        const next = { productId, opening, opened: false };
        result = { ...next, cardFaces: initialFaces(next, 'unseen').cardFaces };
        table.put(next);
        faces.delete(productId);
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
  });
}

function appendOpening(
  transaction: IDBTransaction,
  opening: Opening,
  onInserted: () => void,
  fail: (error: Error) => void,
): void {
  const history = transaction.objectStore('openings');
  const collection = transaction.objectStore('collection');
  const existing = history.get(opening.id);
  existing.onsuccess = () => {
    if (existing.result) {
      if (stable(existing.result) !== stable(opening))
        fail(new Error('记录 ID 已存在且内容不同。'));
      return;
    }
    history.add(opening);
    indexInstances(transaction.objectStore('instances'), opening);
    onInserted();
    const increments = new Map<string, CollectedCard>();
    addToCollection(increments, opening);
    for (const [key, item] of increments) {
      const request = collection.get(key);
      request.onsuccess = () => {
        const old = request.result as CollectedCard | undefined;
        if (old) {
          item.count += old.count;
          if (Date.parse(old.firstOpenedAt) < Date.parse(item.firstOpenedAt))
            item.firstOpenedAt = old.firstOpenedAt;
          if (Date.parse(old.lastOpenedAt) > Date.parse(item.lastOpenedAt))
            item.lastOpenedAt = old.lastOpenedAt;
        }
        collection.put(item);
      };
    }
  };
}

/** The physical tear, history, and holdings succeed or roll back together. */
export async function openTablePack(
  productId: string,
  openingId: string,
  presentation?: (cards: Opening['cards']) => CardFaceState[],
): Promise<CardFaceState[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['table', 'tableFaces', ...STORES], 'readwrite');
    const table = transaction.objectStore('table');
    const faces = transaction.objectStore('tableFaces');
    let failure: Error | undefined;
    let cardFaces: CardFaceState[];
    const fail = (error: Error) => {
      failure = error;
      transaction.abort();
    };
    transaction.oncomplete = () => resolve(cardFaces);
    transaction.onerror = transaction.onabort = () =>
      reject(failure ?? transaction.error ?? new Error('保存本次开包失败。'));
    const request = table.get(productId);
    const saved = faces.get(productId);
    saved.onsuccess = () => {
      const current: TableRecord | undefined = request.result;
      if (!current || current.opening.id !== openingId) {
        fail(new Error('开包台已更新，请查看当前卡包。'));
        return;
      }
      if (current.opened) {
        cardFaces = restoreFaces(faces, current, saved.result);
        return;
      }
      table.put({ ...current, opened: true });
      const progress = initialFaces(current, 'unseen');
      if (presentation) progress.cardFaces = presentation(current.opening.cards);
      cardFaces = progress.cardFaces;
      faces.put(progress);
      appendOpening(transaction, current.opening, () => {}, fail);
    };
  });
}

/** Each turn touches only the current presentation record. IndexedDB serializes simultaneous taps. */
export async function flipTableCard(
  productId: string,
  openingId: string,
  index: number,
): Promise<CardFaceState[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('tableFaces', 'readwrite');
    const faces = transaction.objectStore('tableFaces');
    const request = faces.get(productId);
    let result: CardFaceState[];
    let failure: Error | undefined;
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = transaction.onabort = () =>
      reject(failure ?? transaction.error ?? new Error('翻面进度保存失败。'));
    request.onsuccess = () => {
      const progress: TableFaces | undefined = request.result;
      if (
        !progress ||
        progress.openingId !== openingId ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= progress.cardFaces.length
      ) {
        failure = new Error('当前卡位已更新，请重新查看开包台。');
        transaction.abort();
        return;
      }
      result = progress.cardFaces;
      result[index] = result[index] === 'front' ? 'back' : 'front';
      faces.put(progress);
    };
  });
}

/** Both history and counts commit atomically; concurrent retries only count once. */
export async function commitOpening(opening: Opening): Promise<boolean> {
  validateOpening(opening);
  const snapshot = structuredClone(opening);
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORES, 'readwrite');
    let inserted = false;
    let failure: Error | undefined;
    transaction.oncomplete = () => resolve(inserted);
    transaction.onerror = transaction.onabort = () =>
      reject(failure ?? transaction.error ?? new Error('保存收藏失败。'));
    appendOpening(
      transaction,
      snapshot,
      () => {
        inserted = true;
      },
      (error) => {
        failure = error;
        transaction.abort();
      },
    );
  });
}

export async function exportArchive(): Promise<string> {
  const archive: CollectionArchive = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    openings: await loadOpenings(),
  };
  return JSON.stringify(archive, null, 2);
}

/** Validate the entire archive before creating any write transaction. */
export interface TableSnapshot {
  table: TableRecord;
  progress?: TableFaces;
}
export async function officialBackup() {
  const db = await openDatabase();
  return new Promise<{ log: string; desks: TableSnapshot[] }>((resolve, reject) => {
    const tx = db.transaction(['openings', 'table', 'tableFaces']);
    const rows = tx.objectStore('openings').getAll(),
      active = tx.objectStore('table').getAll(),
      progress = tx.objectStore('tableFaces').getAll();
    tx.onabort = () => reject(tx.error);
    tx.oncomplete = () =>
      resolve({
        log: JSON.stringify({
          schemaVersion: 1,
          exportedAt: new Date().toISOString(),
          openings: rows.result,
        }),
        desks: active.result.map((table: TableRecord) => ({
          table,
          progress: progress.result.find((p: TableFaces) => p.openingId === table.opening.id),
        })),
      });
  });
}
export async function importArchive(
  text: string,
  extra?: { desks: TableSnapshot[]; write: (transaction: IDBTransaction) => void },
): Promise<ImportResult> {
  if (text.length > 50_000_000) throw new Error('导入文件超过 50 MB。');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('导入文件不是有效 JSON。');
  }
  const archive = parsed as Partial<CollectionArchive> | null;
  if (
    !archive ||
    typeof archive !== 'object' ||
    archive.schemaVersion !== 1 ||
    !Array.isArray(archive.openings) ||
    archive.openings.length > 100_000
  )
    throw new Error('不支持的收藏存档格式。');
  const incoming = new Map<string, Opening>();
  let duplicateCount = 0;
  for (const opening of archive.openings) {
    validateOpening(opening);
    validateImportedMedia(opening);
    const existing = incoming.get(opening.id);
    if (existing && stable(existing) !== stable(opening))
      throw new Error('导入文件包含冲突的记录 ID。');
    if (existing) duplicateCount++;
    incoming.set(opening.id, structuredClone(opening));
  }
  for (const { table, progress } of extra?.desks ?? []) {
    validateOpening(table.opening);
    validateImportedMedia(table.opening);
    const row = incoming.get(table.opening.id);
    if (
      table.productId !== table.opening.productId ||
      table.opened !== !!row ||
      (row && stable(row) !== stable(table.opening)) ||
      (progress &&
        (progress.openingId !== table.opening.id ||
          progress.productId !== table.productId ||
          progress.cardFaces.length !== table.opening.cards.length ||
          progress.cardFaces.some((s) => !['front', 'back', 'unseen'].includes(s))))
    )
      throw Error('桌面进度与开包结果不一致');
  }
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(
      ['table', 'tableFaces', ...STORES, ...(extra ? ['studio'] : [])],
      'readwrite',
    );
    extra?.write(transaction);
    const history = transaction.objectStore('openings');
    const collection = transaction.objectStore('collection');
    const table = transaction.objectStore('table');
    let imported = 0;
    let skipped = duplicateCount;
    let failure: Error | undefined;
    transaction.oncomplete = () => resolve({ imported, skipped });
    transaction.onerror = transaction.onabort = () =>
      reject(failure ?? transaction.error ?? new Error('导入收藏失败。'));
    const active = table.getAll();
    const request = history.getAll();
    request.onsuccess = () => {
      const merged = new Map((request.result as Opening[]).map((opening) => [opening.id, opening]));
      for (const current of active.result as TableRecord[]) {
        const importedOpening = incoming.get(current.opening.id);
        if (!importedOpening) continue;
        if (stable(importedOpening) !== stable(current.opening)) {
          failure = new Error('导入记录与当前卡包冲突。');
          transaction.abort();
          return;
        }
        if (!current.opened) {
          table.put({ ...current, opened: true });
          transaction.objectStore('tableFaces').put(initialFaces(current, 'front'));
        }
      }
      for (const [id, opening] of incoming) {
        const existing = merged.get(id);
        if (existing) {
          if (stable(existing) !== stable(opening)) {
            failure = new Error('导入记录与本地同 ID 记录冲突。');
            transaction.abort();
            return;
          }
          skipped++;
        } else {
          merged.set(id, opening);
          history.add(opening);
          indexInstances(transaction.objectStore('instances'), opening);
          imported++;
        }
      }
      for (const snapshot of extra?.desks ?? []) {
        const current = (active.result as TableRecord[]).find(
          (t) => t.productId === snapshot.table.productId,
        );
        if (
          current?.opened ||
          (current && !snapshot.table.opened) ||
          (!snapshot.table.opened && merged.has(snapshot.table.opening.id))
        )
          continue;
        table.put(snapshot.table);
        if (snapshot.progress) transaction.objectStore('tableFaces').put(snapshot.progress);
      }
      const totals = new Map<string, CollectedCard>();
      for (const opening of merged.values()) addToCollection(totals, opening);
      collection.clear();
      for (const item of totals.values()) collection.put(item);
    };
  });
}

/** Reset the current table together with its opening history and counts. */
export async function clearCollection(): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['table', 'tableFaces', ...STORES], 'readwrite');
    transaction.objectStore('table').clear();
    transaction.objectStore('tableFaces').clear();
    transaction.objectStore('openings').clear();
    transaction.objectStore('collection').clear();
    transaction.objectStore('instances').clear();
    transaction.oncomplete = () => resolve();
    transaction.onerror = transaction.onabort = () =>
      reject(transaction.error ?? new Error('清空收藏失败。'));
  });
}
