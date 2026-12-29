import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { candidateFrame, newDesign, repairBounds } from '../../src/lib/studio/project';
import {
  task,
  requireCurrent,
  mergeCandidate,
  bridge,
  stillRaster,
  type Candidate,
} from '../../src/lib/studio/tasks';
import {
  empty,
  lastJob,
  readLocal,
  readTask,
  save,
  stageTask,
  type Snapshot,
} from '../../src/lib/studio/store';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe('review geometry', () => {
  it('rejects an animated or mislabeled candidate before rendering', () => {
    const bytes = new TextEncoder().encode('RIFF0000WEBPVP8X0000\x02');
    expect(stillRaster(bytes.buffer, 'webp')).toBe(false);
    expect(stillRaster(bytes.buffer, 'png')).toBe(false);
    bytes[20] = 0;
    expect(stillRaster(bytes.buffer, 'webp')).toBe(true);
  });
  it('fits all provider pixels in either orientation and does not upscale player art', () => {
    expect(candidateFrame(1024, 1536, 1000, 1400, false)).toEqual({
      width: 1097,
      height: 1536,
      x: 36,
      y: 0,
      w: 1024,
      h: 1536,
    });
    expect(candidateFrame(1536, 1024, 1400, 1000, false)).toEqual({
      width: 1536,
      height: 1097,
      x: 0,
      y: 36,
      w: 1536,
      h: 1024,
    });
    expect(candidateFrame(50, 70, 1000, 1400, false).width).toBe(50);
    expect(() => candidateFrame(1400, 1000, 1000, 1400, false)).toThrow(/比例/);
  });
  it('rejects drift, undersized repairs, and an open or empty repair mask', () => {
    expect(() => candidateFrame(1024, 1536, 1000, 1400, true)).toThrow(/比例/);
    expect(() => candidateFrame(500, 700, 1000, 1400, true)).toThrow(/分辨率/);
    expect(() => repairBounds([0, 0, 100, 100], 100, 140)).toThrow();
    expect(() => repairBounds([9, 20, 8, 30], 100, 140)).toThrow();
    expect(repairBounds([10, 20, 30, 40], 140, 100)).toEqual({ x: 14, y: 20, w: 28, h: 20 });
  });
});

describe('task review receipts', () => {
  it('fails closed for cloud work and blocks accidental retries on disconnect', async () => {
    const p = newDesign();
    await expect(task(p, 'background', '测试', 'api', false, null)).rejects.toThrow(/授权/);
    await expect(
      task({ ...p, edition: 'base:251' }, 'back', '测试', 'api', true, null),
    ).rejects.toThrow(/授权/);
    const job = await task(p, 'background', '测试', 'api', true, null);
    const offline = vi.fn().mockRejectedValue(new TypeError('offline'));
    vi.stubGlobal('fetch', offline);
    await expect(bridge('jobs', 'paired', job)).rejects.toThrow('offline');
    expect((await readTask(job.jobId))?.state).toBe('sent');
    await expect(task(p, 'background', '测试', 'api', true, null)).rejects.toThrow(/已提交/);
    await expect(task(p, 'background', '测试', 'api', true, null, 'different')).rejects.toThrow(
      /已提交/,
    );
    expect((await task(p, 'background', '测试', 'api', true, null, job.jobId)).jobId).toBe(
      job.jobId,
    );
    expect(offline).toHaveBeenCalledOnce();
  });
  it('recovers after a failed write, then consumes the reply and project in one transaction', async () => {
    const p = newDesign();
    const data = { ...empty(), projects: [p] };
    await save({ version: 0, data });
    const job = await task(p, 'background', '纯色', 'local', true, null);
    expect(job.allowExternal).toBe(false);
    expect(job.policy.scope).toBe('player');
    const { sent } = (await readTask(job.jobId))!;
    await expect(requireCurrent({ ...p, version: 2 }, sent)).rejects.toThrow(/更改/);
    await expect(requireCurrent({ ...p, edition: 'base:1' }, sent)).rejects.toThrow(/更改/);
    await expect(requireCurrent({ ...p, background: 'changed' }, sent)).rejects.toThrow(/更改/);
    const candidate: Candidate = {
      sent,
      sha256: 'a'.repeat(64),
      image: 'approved',
      original: 'raw',
      width: 1000,
      height: 1400,
      frame: candidateFrame(1000, 1400, 1000, 1400, false),
      difference: undefined,
      bounds: undefined,
    };
    await stageTask(sent, candidate);
    await expect(stageTask(sent, { ...candidate, sha256: 'b'.repeat(64) })).rejects.toThrow(/已有/);
    const restored = await readTask((await lastJob(p.id))!);
    expect(restored?.candidate?.original).toBe('raw');
    const merged = { ...p, ...mergeCandidate(p, candidate), version: 2 };
    const next = { version: 1, data: { ...data, projects: [merged] } };
    const put = IDBObjectStore.prototype.put;
    const fail = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value,
      key,
    ) {
      const result = put.call(this, value, key);
      if (key === 'workspace') result.onsuccess = () => this.transaction.abort();
      return result;
    });
    await expect(save(next, candidate)).rejects.toThrow();
    fail.mockRestore();
    expect((await readLocal<Snapshot>('workspace'))?.data.projects[0]).toEqual(p);
    expect((await readTask(job.jobId))?.state).toBe('pending');
    await expect(save({ ...next, version: 0 }, candidate)).rejects.toThrow();
    expect((await readTask(job.jobId))?.state).toBe('pending');
    await save(next, candidate);
    expect((await readTask(job.jobId))?.state).toBe('applied');
    expect((await readLocal<Snapshot>('workspace'))?.data.projects[0]).toEqual(merged);
    await expect(stageTask(sent, candidate)).rejects.toThrow(/已应用/);
    await expect(save({ ...next, version: 2 }, candidate)).rejects.toThrow();
    expect((await readLocal<Snapshot>('workspace'))?.version).toBe(2);
  });
});
