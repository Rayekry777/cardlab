import { createHash } from 'node:crypto';
import pilot from './art-pilot.json' with { type: 'json' };

// Membership is explicit. A new checklist group must not quietly enter a verified run.
/** @typedef {import('./batch-types').Face} Face */
/** @type {Record<string, string[]>} */
export const batches = {
  A: ['base-cards'],
  B: [
    'youthquake',
    'sleek-finishers',
    'destiny',
    'instinct',
    'voices',
    'loading',
    'generation-rising',
    'tall-tales',
    'clutch-gene',
  ],
  C: [
    'xs-and-whoas',
    'rock-stars',
    'lets-go',
    'ultra-violet',
    'radiating-rookies',
    'helix',
    'finals',
    'topps-chrome-gold-logoman',
    'topps-chrome-gold-logoman-ii',
  ],
  D: ['base-card-variations'],
  E: [
    'topps-chrome-autographs-rookies',
    'topps-autograph-issue-rookies',
    'next-stop-signatures',
    'topps-chrome-autographs',
    'sky-write-signatures',
    'signature-style',
  ],
};
/** @param {string} group */
export function batchOf(group) {
  const hits = Object.keys(batches).filter((k) => batches[k].includes(group));
  if (hits.length !== 1) throw Error('Ambiguous or missing batch for ' + group);
  return hits[0];
}
export const pilotKeys = pilot.flatMap(({ id }) => [id + '/front', id + '/back']);
// Review decisions can change without invalidating the image evidence.
/** @param {Pick<import('./batch-types').LiveAudit, 'rows'|'renderer'>} audit */
export function evidenceKey({ rows, renderer }) {
  const sum = createHash('sha256').update(renderer);
  for (const row of rows) sum.update(JSON.stringify([row.key, row.hash]));
  return sum.digest('hex');
}
/** @param {Partial<import('../src/lib/experience/types').ExperienceCard>} card
 * @param {unknown} recipe */
export function proofKey(card, recipe) {
  // Do not include the edition name: it would conceal two visually identical recipes.
  return createHash('sha256')
    .update(JSON.stringify([recipe, card.transform, card.photographedGlare, card.imageKind]))
    .digest('hex');
}
/** @param {Face[]} rows */
export function examine(rows) {
  const index = new Map(rows.map((r) => [r.key, r]));
  if (index.size !== rows.length) throw Error('Duplicate face in audit');
  const pairs = [],
    errors = [];
  for (const r of rows) {
    if (r.invalid?.length || r.type === 'missing' || r.issues.includes('check-identity'))
      errors.push([r.key, 'source']);
    if (
      (r.type === 'physical-card' || r.type === 'parallel') &&
      r.issues.some(
        (issue) =>
          issue.startsWith('fixed-') ||
          issue === 'edge-reflection' ||
          issue === 'reflected-surroundings',
      ) &&
      !r.suppressed
    )
      errors.push([r.key, 'fixed-glare']);
    if (r.type !== 'parallel') continue;
    const other = r.key
      .replace(/^base-refractor-gold-wave:/, 'base-refractor-gold:')
      .replace(/^base-refractor-negative:/, 'base-refractor:');
    if (other === r.key) continue;
    const ref = index.get(other);
    if (!ref || ref.type !== 'parallel' || r.origin !== ref.origin) continue;
    const distinct = !!r.optical && !!ref.optical && r.optical !== ref.optical;
    pairs.push({ key: r.key, peer: other, distinct });
    if (!distinct) errors.push([r.key, 'duplicate-recipe']);
  }
  const outstanding = pilotKeys.filter((key) => {
    const face = index.get(key);
    return face?.decision?.state !== 'accepted' || !face.hash || face.decision.hash !== face.hash;
  });
  const missing = pilotKeys.filter((key) => !index.get(key)?.pilot);
  if (missing.length) throw Error('Missing pilot faces ' + missing);
  const waves = Object.keys(batches).map((batch) => {
    const contents = rows.filter((x) => x.batch === batch);
    /** @param {(face:Face)=>boolean} f */
    const count = (f) => contents.filter(f).length;
    return {
      batch,
      groups: batches[batch],
      editions: count((r) => r.key.endsWith('/front')),
      faces: contents.length,
      simulated: count((r) => r.simulated),
      accepted: count((r) => r.decision?.state === 'accepted'),
      replace: count((r) => r.press === 'replace'),
      pending: count((r) => !r.decision),
      flagged: count((r) => r.decision?.state === 'fix'),
    };
  });
  return {
    waves,
    pairs,
    errors,
    pilot: { total: pilotKeys.length, outstanding },
    readyForBatch: !errors.length && !outstanding.length,
  };
}
