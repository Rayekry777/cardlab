// Validate local evidence only. This module never writes to the active gallery.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { batches, examine, pilotKeys, evidenceKey } from './art-batches.mjs';

/** @param {string} batch
 * @param {import('./batch-types').LiveAudit} audit
 * @param {import('./batch-types').BatchEvidence} evidence */
export function inspectBatch(batch, audit, evidence) {
  const { decoded, review, optics, comparisons, staging, stagedHash, allFaces, index } = evidence;
  const { rows } = audit;
  const digest = evidenceKey(audit);
  const proof = examine(rows);
  const problems = [];
  const group = rows.filter((r) => r.batch === batch);
  if (!group.length) throw Error('Unknown or empty batch ' + batch);
  if (proof.errors.length) problems.push('face-integrity');
  if (proof.pilot.outstanding.length) problems.push('human-pilot-review');
  if (
    decoded?.summary?.invalid !== 0 ||
    decoded.summary.affected !== 0 ||
    decoded.summary.renderer !== audit.renderer ||
    decoded.summary.files !== Object.keys(audit.files).length ||
    Object.keys(audit.files).some((url) => !decoded.images?.[url] || decoded.images[url].error)
  )
    problems.push('decode');
  if (
    review?.evidence !== digest ||
    review.stats?.faces !== rows.length ||
    review.stats?.bad?.length !== 0 ||
    review.errors?.length !== 0 ||
    review.pilot?.length !== pilotKeys.length ||
    !pilotKeys.every((key, i) => review.pilot[i]?.split(' ')[0] === key)
  )
    problems.push('pilot-proof');
  if (
    optics?.evidence !== digest ||
    !optics.passed ||
    optics.pairs?.length !== 4 ||
    optics.angles?.length !== 8 ||
    optics.errors?.length !== 0
  )
    problems.push('lighting');
  if (
    comparisons?.evidence !== digest ||
    !comparisons.complete ||
    comparisons.errors?.length !== 0 ||
    comparisons.issues?.length !== 0 ||
    !proof.pairs.length ||
    comparisons.comparisons?.length !== proof.pairs.length ||
    proof.pairs.some(({ key, peer }, i) => {
      const shot = comparisons.comparisons[i];
      return shot?.key !== key || shot.peer !== peer || !(shot.changed >= 0.035);
    })
  )
    problems.push('parallel-pairs');
  if (
    allFaces?.evidence !== digest ||
    !allFaces.complete ||
    allFaces.errors?.length !== 0 ||
    allFaces.faces !== rows.length ||
    allFaces.checks?.length !== rows.length ||
    !coversCurrentFaces(rows, allFaces.checks)
  )
    problems.push('full-render');
  const entries = new Map((staging?.details ?? []).map((x) => [x.face, x]));
  if (
    !stagedHash ||
    staging?.scope !== 'all' ||
    staging.errors?.length !== 0 ||
    !entries.size ||
    entries.size !== staging.expected ||
    entries.size !== staging.counts?.verifiedFaces ||
    entries.size !== Object.keys(index?.faces ?? {}).length ||
    staging.stagedHash !== stagedHash ||
    !index ||
    Array.from(entries.values()).some(
      (x) => index.faces[x.sha]?.face !== x.face || index.faces[x.sha]?.geometry !== x.geometry,
    )
  )
    problems.push('staged-bundles');

  /** @type {Map<string, import('./batch-types').Face[]>} */
  const references = new Map();
  for (const r of rows) {
    if (!r.origin) continue;
    const key = r.origin + '/' + r.key.split('/')[1];
    const refs = references.get(key) ?? [];
    refs.push(r);
    references.set(key, refs);
  }
  const sources = [],
    excluded = [],
    affected = [];
  // A derived face must never authorize changing its parent in another batch.
  for (const r of group) {
    if (r.type !== 'physical-card') continue;
    const original = entries.get(r.key);
    const dependents = references.get(r.key) ?? [];
    const reason = !original
      ? 'missing-source'
      : original.issue
        ? 'invalid-source'
        : original.press !== 'pass'
          ? 'print-' + original.press
          : r.key.endsWith('/front') && original.maskStatus !== 'generated'
            ? 'mask-review'
            : dependents.some((x) => x.decision?.state === 'fix')
              ? 'returned-for-repair'
              : null;
    if (reason) excluded.push({ key: r.key, reason });
    else {
      sources.push(r.key);
      affected.push(...dependents.map((d) => d.key));
    }
  }
  if (!sources.length) problems.push('no-eligible-originals');
  return {
    batch,
    evidence: digest,
    stagedHash,
    ready: !problems.length,
    problems,
    pilotOutstanding: proof.pilot.outstanding,
    total: group.length,
    simulated: group.filter((r) => r.simulated).length,
    sources,
    affected,
    excluded,
  };
}

/**
 * @param {import('./batch-types').Face[]} rows
 * @param {{key:string,batch:string}[]} checks
 */
function coversCurrentFaces(rows, checks) {
  const drawn = new Map(checks.map((item) => [item.key, item.batch]));
  return drawn.size === rows.length && rows.every((row) => drawn.get(row.key) === row.batch);
}

function main() {
  const strict = process.argv.includes('--strict');
  const names = process.argv.slice(2).filter((arg) => arg !== '--strict');
  if (new Set(names).size !== names.length || names.some((name) => !Object.hasOwn(batches, name)))
    throw Error('Expected distinct batches A, B, C, D or E');
  if (strict) {
    const run = spawnSync(process.execPath, ['scripts/audit-faces.mjs'], { encoding: 'utf8' });
    if (run.status !== 0) throw Error(run.stderr || 'Could not refresh the active gallery');
  }
  const dir = 'var/cardlab/audit/';
  /** @param {string} file */
  const read = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
  const audit = read(dir + 'current.json');
  if (!audit) throw Error('Run npm run qa:pilot first');
  const staged = 'var/cardlab/renders/all/render-index.json';
  const evidence = {
    decoded: read(dir + 'decoded.json'),
    review: read('var/qa/pilot/results.json'),
    optics: read('var/qa/optical-regression/report.json'),
    comparisons: read('var/qa/pair-proof/results.json'),
    allFaces: read('var/qa/all-faces/results.json'),
    staging: read('var/qa/render-bundles/all.json'),
    stagedHash: existsSync(staged)
      ? createHash('sha256').update(readFileSync(staged)).digest('hex')
      : null,
    index: read(staged),
  };
  for (const batch of names.length ? names : Object.keys(batches)) {
    const result = inspectBatch(batch, audit, evidence);
    const path = dir + 'batch-' + batch + '.json';
    const temp = path + '.' + process.pid + '.tmp';
    writeFileSync(temp, JSON.stringify(result, null, 2));
    renameSync(temp, path);
    console.log(
      batch,
      result.sources.length,
      'eligible originals,',
      result.affected.length,
      'affected faces,',
      result.ready ? 'ready for local activation' : 'blocked by ' + result.problems.join(', '),
    );
    if (strict && !result.ready) process.exitCode = 1;
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();
