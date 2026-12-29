import test from 'node:test';
import assert from 'node:assert/strict';
import { evidenceKey, pilotKeys, examine } from '../../scripts/art-batches.mjs';
import { inspectBatch } from '../../scripts/batch-gate.mjs';

// Synthetic only. Never read or mutate a real review ledger.
function fixture() {
  const rows = pilotKeys.map((key, i) => ({
    key,
    pilot: true,
    simulated: false,
    optical: key,
    batch: 'A',
    hash: String(i),
    type: 'physical-card',
    issues: [],
    origin: key.split('/')[0],
    decision: { state: 'accepted', hash: String(i) },
  }));
  for (const row of rows) {
    if (row.key.startsWith('base-refractor-gold') && row.key.endsWith(':16/front')) {
      row.type = 'parallel';
      row.origin = 'base:16';
      row.optical = row.key;
      row.simulated = true;
    }
  }
  const audit = { renderer: 'synthetic-v1', rows, files: {} };
  const evidence = evidenceKey(audit);
  const face = 'base:16/front';
  const inputs = {
    decoded: { summary: { renderer: audit.renderer, files: 0, invalid: 0, affected: 0 } },
    review: { evidence, pilot: pilotKeys, stats: { faces: rows.length, bad: [] }, errors: [] },
    optics: { evidence, passed: true, angles: Array(8), pairs: Array(4), errors: [] },
    comparisons: {
      evidence,
      complete: true,
      errors: [],
      issues: [],
      comparisons: examine(rows).pairs.map((p) => ({ ...p, changed: 0.25 })),
    },
    allFaces: {
      evidence,
      complete: true,
      errors: [],
      faces: rows.length,
      checks: rows.map(({ key, batch }) => ({ key, batch })),
    },
    staging: {
      scope: 'all',
      stagedHash: '123',
      expected: 1,
      counts: { verifiedFaces: 1 },
      details: [{ sha: '1', face, geometry: 'g1', press: 'pass', maskStatus: 'generated' }],
      errors: [],
    },
    index: { faces: { 1: { face, geometry: 'g1' } } },
    stagedHash: '123',
  };
  return { audit, inputs, run: () => inspectBatch('A', audit, inputs) };
}
test('one eligible original includes affected simulations without promoting them', () => {
  const { run } = fixture();
  assert.equal(run().ready, true);
  assert.deepEqual(run().sources, ['base:16/front']);
  assert.equal(run().affected.length, 3);
});
test('a new image or missing review invalidates previous evidence', () => {
  const { run, audit } = fixture();
  audit.rows[0].hash = 'fresh';
  assert.ok(run().problems.includes('human-pilot-review'));
  assert.ok(run().problems.includes('full-render'));
  audit.rows[0].decision.hash = 'fresh';
  assert.ok(!run().problems.includes('human-pilot-review'));
  assert.ok(run().problems.includes('lighting'));
});
test('identical plates or missing pixel comparisons block the batch', () => {
  const { run, audit, inputs } = fixture();
  assert.equal(inputs.comparisons.comparisons.length, 1);
  inputs.comparisons.comparisons[0].changed = 0;
  assert.ok(run().problems.includes('parallel-pairs'));
  for (const row of audit.rows) row.optical = 'same';
  assert.ok(run().problems.includes('face-integrity'));
});
test('stale manifests, unverified masks, replacements and manual returns are excluded', () => {
  const { run, inputs, audit } = fixture();
  inputs.stagedHash = 'changed';
  assert.ok(run().problems.includes('staged-bundles'));
  const row = inputs.staging.details[0];
  row.press = 'replace';
  assert.deepEqual(run().sources, []);
  row.press = 'pass';
  row.maskStatus = 'review';
  assert.deepEqual(run().sources, []);
  row.maskStatus = 'generated';
  const returned = audit.rows.find((r) => r.simulated);
  assert.ok(returned);
  returned.decision.state = 'fix';
  assert.deepEqual(run().sources, []);
});
test('repeated screenshot entries cannot substitute for a missing face', () => {
  const { run, inputs } = fixture();
  inputs.allFaces.checks[1] = inputs.allFaces.checks[0];
  assert.ok(run().problems.includes('full-render'));
});
test('missing reports fail closed and cannot be mistaken for approval', () => {
  const { audit } = fixture();
  const report = inspectBatch('A', audit, {});
  assert.equal(report.ready, false);
  assert.ok(report.problems.includes('pilot-proof'));
  assert.ok(report.problems.includes('staged-bundles'));
  assert.throws(() => inspectBatch('Z', audit, {}));
});
