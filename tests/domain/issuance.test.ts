import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { defaultRules, issue, nextPack, type Batch } from '../../src/lib/issuance/engine';
import { initialReveal, revealTier } from '../../src/lib/experience/reveal';
import { createHobbyOpening } from '../../src/lib/hobby';
import { newDesign } from '../../src/lib/studio/project';
import { empty, previewImport, save, readLocal, type Snapshot } from '../../src/lib/studio/store';
import { simulated, templates } from '../../src/lib/cards/templates';
import release from '../../src/lib/hobby/data/v1.json';
const item = (id: string, supply = 0, group = 'base', weight = 1) => ({
  id,
  group,
  tier: group === 'hit' ? 3 : 0,
  supply,
  weight,
});
const one = { ...defaultRules(), slots: [{ group: '', count: 1 }] };
describe('private packs', () => {
  it('assigns a complete permutation, consumes the last pack once and freezes its rules', () => {
    const r = { ...one, finite: true, perBox: 105 };
    const cards = [item('a', 1), item('b', 5), item('c', 99)];
    let b = issue(r, cards, 'run');
    expect(b.schedule).toEqual(issue(r, cards, 'run').schedule);
    for (const c of cards) {
      const ids = b.schedule
        .flat()
        .filter((d) => d.id === c.id)
        .map((p) => p.serial)
        .sort((a, b) => a! - b!);
      expect(ids).toEqual(Array.from({ length: c.supply }, (_, i) => i + 1));
    }
    r.name = 'changed';
    expect(b.rules.name).toBe(one.name);
    for (let i = 0; i < 105; i++) b = nextPack(b).batch;
    expect(() => nextPack(b)).toThrow('售罄');
  });
  it.each([true, false])(
    'keeps a rolling guarantee across boxes with no duplicates, finite=%s',
    (finite) => {
      const rules = {
        ...one,
        finite,
        unique: true,
        perBox: 2,
        boxes: 6,
        slots: [
          { group: '', count: 1 },
          { group: 'base', count: 1 },
        ],
        window: 3,
        guarantee: 'hit',
      };
      let b = issue(rules, [item('a'), item('b'), item('h', 4, 'hit', 0.0000001)], 'fixed');
      for (let i = 1; i <= 12; i++) {
        const n = nextPack(b);
        b = n.batch;
        const [a, c] = n.record.pulls;
        expect(a.id).not.toBe(c.id);
        expect(c.id).not.toBe('h');
        expect(a.id === 'h').toBe(i % 3 === 0);
        expect(n.record.faces[0]).toBe(i % 3 === 0 ? 'unseen' : 'front');
      }
    },
  );
  it('reserves scarce copies for later packs when a low-weight card must recur', () => {
    const b = issue(
      { ...one, slots: [{ group: '', count: 2 }], perBox: 3, finite: true, unique: true },
      [item('always', 3, 'base', 1e-6), item('a', 1), item('b', 1), item('c', 1)],
      'unique',
    );
    expect(b.schedule.every((p) => p.some((c) => c.id === 'always'))).toBe(true);
  });
  it('validates empty pools, stock, duplicates, and unavailable guarantees', () => {
    expect(() => issue(one, [])).toThrow('选择卡片');
    expect(() => issue({ ...one, finite: true }, [item('a', 9)])).toThrow('库存');
    expect(() => issue({ ...defaultRules(), unique: true }, [item('a')])).toThrow('不同');
    expect(() => issue({ ...one, window: 2, guarantee: 'hit' }, [item('a')])).toThrow('保底');
  });
  it('allows simulated repeats and respects weights', () => {
    let b = issue(one, [item('a', 1, 'base', 1), item('b', 1, 'base', 3)], 'distribution');
    let hits = 0;
    for (let i = 0; i < 10000; i++) {
      const result = nextPack(b);
      b = result.batch;
      if (result.record.pulls[0].id === 'a') hits++;
    }
    expect(hits).toBeGreaterThan(2300);
    expect(hits).toBeLessThan(2700);
  });
});
describe('visual provenance', () => {
  it('preserves scans, refuses unrelated cards and never invents a signature', () => {
    const card = {
      id: 'base:52',
      name: 'A',
      team: 'Test',
      number: '52',
      material: 'chrome' as const,
      subtitle: 'base',
      frontUrl: 'photo',
      inkMaskUrl: 'mask',
    };
    expect(simulated(card, card)).toBe(card);
    const missing = { ...card, id: 'base-refractor-prism:52', frontUrl: undefined };
    expect(simulated(missing, { ...card, team: 'Other' })).toBe(missing);
    expect(simulated(missing, { ...card, number: '53' })).toBe(missing);
    expect(simulated(missing, card).imageKind).toBe('parallel');
    expect(simulated({ ...missing, id: 'signature-style-superfractor:TEST' }, card).imageKind).toBe(
      'template',
    );
    expect(templates.map((x) => x.group)).toEqual(Object.keys(release.groups));
  });
  it('handles default, override and multiple matching rules once', () => {
    const rule = { threshold: 20, override: {} };
    expect(revealTier('base', rule)).toBe(0);
    expect(revealTier('signature-style-superfractor', rule)).toBe(4);
    expect(
      revealTier('signature-style-superfractor', {
        ...rule,
        override: { 'signature-style-superfractor': 0 },
      }),
    ).toBe(0);
    const o = createHobbyOpening({ seed: 'mixed', id: 'test', createdAt: '2026-10-01' });
    expect(initialReveal(o.cards, rule)).toEqual(
      o.cards.map((c) => (revealTier(c.variantId, rule) ? 'unseen' : 'front')),
    );
  });
});
describe('local workspace', () => {
  it('limits two competing writes to one winner, rejects corrupt archives, detects forks and replays a batch', async () => {
    const design = newDesign();
    const { batch, record } = nextPack(
      issue({ ...one, finite: true, perBox: 1 }, [design], 'sample'),
    );
    const data = {
      ...empty(),
      projects: [design],
      published: [design],
      batches: [batch],
      events: [record],
    };
    const file = async (b: Batch) => {
      const payload = { scope: 'backup', data: { ...data, batches: [b] } };
      const hash = Buffer.from(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(payload))),
      ).toString('hex');
      return new File(
        [JSON.stringify({ format: 'CardLab', version: 2, payload, hash })],
        'sample.clbackup',
      );
    };
    const f = await file(batch);
    const a = await previewImport(f, empty());
    const concurrent = await Promise.allSettled([a.apply(0), save({ version: 0, data })]);
    expect(concurrent.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    const saved = await readLocal<Snapshot>('workspace');
    expect(saved?.version).toBe(1);
    expect(saved?.data.events).toEqual(data.events);
    expect((await previewImport(f, data)).label).toContain('新增 0');
    await expect(previewImport(await file({ ...batch, schedule: [] }), data)).rejects.toThrow(
      '库存',
    );
    await expect(previewImport(f, { ...data, events: [{ ...record, date: 0 }] })).rejects.toThrow(
      '分叉',
    );
    await expect(
      previewImport(new File([(await f.text()).replace('Rookie', 'Rook1e')], 'bad'), data),
    ).rejects.toThrow('损坏');
  });
});
