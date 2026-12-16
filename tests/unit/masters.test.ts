import { describe, it, expect } from 'vitest';
import { checklist, describeSide, sameSeries } from '../../src/lib/cards/manifest';
import { catalogProof, roomEntries, templateSource } from '../../src/lib/nba-catalog';
import { simulated } from '../../src/lib/cards/templates';
import { withTemporarySides } from '../../src/lib/cards/temporary';
import { materialOf } from '../../src/lib/render/material';
import { reviewed, type AuditRow } from '../../scripts/reviews';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const all = [...checklist()];
const pilot = all.find((c) => c.id === 'tall-tales-superfractor:TT-16')!;
describe('edition coverage', () => {
  it('keeps every listed identity distinct', () => {
    expect(all).toHaveLength(12201);
    expect(new Set(all.map((x) => x.id)).size).toBe(all.length);
    const entries = new Set(roomEntries([], true).map((c) => c.id));
    expect(all.every((c) => entries.has(c.id))).toBe(true);
  });
  it('binds an insert to the correct variant and player', () => {
    const base = { ...pilot, id: 'tall-tales:TT-16', frontUrl: '/sample.webp' };
    expect(sameSeries(pilot, base)).toBe(true);
    expect(sameSeries(pilot, { ...base, team: 'changed' })).toBe(false);
    expect(simulated(pilot, base).sourceId).toBe(base.id);
    expect(simulated(pilot, { ...base, name: 'different' }).frontUrl).toBeUndefined();
    const ref = templateSource(pilot);
    if (ref?.frontUrl && catalogProof(base).imageKind === 'physical-card')
      expect(ref.id).toBe(base.id);
  });
  it('does not invent the back or present an unknown photo as real', () => {
    const art = withTemporarySides(pilot);
    expect(art.imageKind).toBe('record');
    expect(describeSide(art, true)).toBe('临时模拟');
    expect(art.backUrl).not.toBe(art.frontUrl);
    expect(withTemporarySides({ ...pilot, backUrl: 'real' }).backUrl).toBe('real');
    expect(materialOf(pilot).roughness).toBeLessThan(
      materialOf({ ...pilot, id: 'base:251', material: 'chrome' }).roughness,
    );
  });
  it('invalidates changed sides only', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cardlab-review-')),
      log = join(dir, 'events');
    const rows = [
      { key: 'front', hash: 'new' },
      { key: 'back', hash: 'same' },
    ] as AuditRow[];
    writeFileSync(
      log,
      [
        { key: 'front', hash: 'old', state: 'accepted' },
        { key: 'back', hash: 'same', state: 'fix' },
      ]
        .map((r) => JSON.stringify(r))
        .join('\n'),
    );
    try {
      expect(reviewed(rows, log)).toMatchObject({ accepted: 0, pending: 1, fix: 1 });
    } finally {
      unlinkSync(log);
      rmdirSync(dir);
    }
  });
});
