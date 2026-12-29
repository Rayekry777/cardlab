import { createServer } from 'vite';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import pilot from './art-pilot.json' with { type: 'json' };
import { batchOf, proofKey } from './art-batches.mjs';
process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const baseline = process.argv.includes('--baseline');
const folder = 'var/cardlab/audit';
mkdirSync(folder, { recursive: true });
const file = folder + '/' + (baseline ? 'baseline' : 'current') + '.json';
if (baseline && existsSync(file)) throw Error('Baseline already exists');
const hash = (x) => createHash('sha256').update(x).digest('hex');
const json = (p, d) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : d);
const release = json('src/lib/hobby/data/v1.json');
const quality = new Map(
  (json('docs/nba-art-quality.json', {}).sides ?? []).map((x) => [x.id + '/' + x.side, x]),
);
const press = new Map(
  (json('var/qa/press/report.json', {}).faces ?? []).map((f) => [f.id + '/' + f.side, f]),
);
for (const [id, r] of quality) {
  const check = press.get(id);
  if (!check || check.sha !== r.display?.sha256) continue;
  r.press = check.status;
  r.issues = [...new Set([...(r.issues ?? []), ...check.flags, ...check.blockers])];
}
const seed = new Map(pilot.map(({ id, goal }) => [id, goal]));
if (seed.size !== pilot.length) throw Error('Duplicate pilot edition');
const files = new Map();
function digest(url) {
  if (!url) return null;
  if (url.startsWith('data:')) return hash(url);
  if (files.has(url)) return files.get(url);
  const path = resolve('static', url.slice(1));
  const h =
    path.startsWith(resolve('static') + sep) && existsSync(path) ? hash(readFileSync(path)) : null;
  files.set(url, h);
  return h;
}
const vite = await createServer({
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false },
});
try {
  const lib = await vite.ssrLoadModule('/src/lib/nba-catalog.ts');
  const { materialOf } = await vite.ssrLoadModule('/src/lib/render/material.ts');
  const direct = lib.roomEntries([]);
  const catalog = new Map(direct.map((x) => [x.id, x]));
  const rows = [],
    unlisted = [],
    ids = new Set(),
    stats = { front: {}, back: {} },
    groups = {};
  const views = [
    'src/lib/nba-catalog.ts',
    'src/lib/cards/temporary.ts',
    'src/lib/render/material.ts',
    'src/lib/experience/nba-foil.ts',
    'src/lib/ui/CollectionRoom.svelte',
    'src/lib/cards/templates.ts',
    'src/lib/render/foil.frag',
    'src/lib/render/surface.ts',
    'src/lib/experience/HoloCard.svelte',
    'src/lib/experience/StormSky.svelte',
    'src/lib/experience/storm-sky.ts',
    'src/lib/experience/StormReplay.svelte',
    'src/lib/experience/replay.ts',
    'src/lib/experience/reveal-director.ts',
    'src/lib/experience/SeamLight.svelte',
    'src/lib/render/Optics.svelte',
    'src/lib/ui/PrintLoupe.svelte',
    'src/lib/ui/CardInspector.svelte',
    'src/lib/render/quality.svelte.ts',
    'src/lib/experience/PackExperience.svelte',
    'src/lib/experience/types.ts',
    'scripts/gallery-display.ts',
  ];
  const modules = Object.fromEntries(views.map((p) => [p, hash(readFileSync(p))]));
  const renderer = hash(JSON.stringify(modules));
  for (const e of release.events) {
    const pool = release.groups[e.group];
    if (!pool) {
      unlisted.push(e.id);
      continue;
    }
    for (const [number, [name, team]] of Object.entries(pool)) {
      const id = e.id + ':' + number;
      if (ids.has(id)) throw Error('duplicate ' + id);
      ids.add(id);
      const c = {
        id,
        number,
        name,
        team: team ?? '',
        subtitle: e.label.replace(/Refrators|Refactors/g, 'Refractors'),
        material: /prism|superfractor/.test(e.id)
          ? 'prism'
          : /fractor|speckle/.test(e.id)
            ? 'refractor'
            : 'chrome',
      };
      const candidate = lib.templateSource(c);
      const match = catalog.get(e.group + ':' + number);
      const card = lib.displayCard(c);
      groups[e.group] = (groups[e.group] ?? 0) + 1;
      for (const side of ['front', 'back']) {
        const front = side === 'front',
          key = id + '/' + side;
        const type = front
          ? card.frontUrl
            ? card.imageKind
            : 'missing'
          : card.backSimulated
            ? 'simulation'
            : card.backUrl
              ? 'physical-card'
              : 'missing';
        const origin =
          type === 'record'
            ? null
            : front
              ? (card.sourceId ?? (card.derivedVisual ? (candidate?.id ?? null) : id))
              : card.backSimulated
                ? null
                : id;
        const ref = origin ? quality.get(origin + '/' + side) : null;
        const deps = (
          front
            ? [
                card.frontUrl,
                card.masterUrl,
                card.layerMasterUrl,
                card.layerPreviewUrl,
                card.frontPrintUrl,
                card.galleryPreviewUrl,
                card.galleryTileUrl,
                card.layerUrl,
                card.overlayUrl,
                card.layerMask,
                card.inkMaskUrl,
                card.foilMaskUrl,
                card.textureUrl,
              ]
            : [
                card.backUrl,
                card.backMasterUrl,
                card.backPrintUrl,
                card.backPreviewUrl,
                card.backTileUrl,
              ]
        ).filter(Boolean);
        const invalid = deps.filter((x) => {
          const d = digest(x);
          const expected = x.match(/^\/previews\/nba-local\/(?:masters\/)?([a-f0-9]{64})\./)?.[1];
          return !d || (!!expected && d !== expected);
        });
        const issues = [...(ref?.issues ?? [])];
        if (
          front &&
          card.derivedVisual &&
          match?.inkMaskUrl &&
          match.name === name &&
          match.team === team &&
          match.id !== candidate?.id
        )
          issues.push('check-series-source');
        if (!deps.length) issues.push('missing');
        if (invalid.length) issues.push('broken-layer');
        if (
          (card.name !== name || card.number !== number || card.team !== c.team) &&
          type === 'physical-card'
        )
          issues.push('check-identity');
        const simulated = front ? !!card.derivedVisual : !!card.backSimulated;
        const recipe = front ? materialOf(card) : null;
        const optical = front ? proofKey(card, recipe) : undefined;
        const sourceHash = hash(
          JSON.stringify([origin, type, deps.map(digest), ref?.display?.sha256]),
        );
        const fingerprint = hash(
          JSON.stringify([
            key,
            renderer,
            type,
            origin,
            simulated,
            deps.map(digest),
            issues,
            ref?.quality,
            ref?.glare,
            ref?.watermark,
            ref?.press,
            optical,
            name,
            team,
          ]),
        );
        rows.push({
          key,
          pilot: seed.has(id),
          goal: seed.get(id),
          batch: batchOf(e.group),
          sourceHash,
          optical,
          glare: ref?.glare,
          suppressed: front ? !!card.photographedGlare : !!card.backPhotographedGlare,
          landscape: front && !!card.width && !!card.height && card.width > card.height,
          group: e.group,
          name,
          type,
          origin: origin ?? null,
          simulated,
          quality: ref?.quality,
          press: ref?.press,
          issues,
          invalid: invalid.length ? invalid : undefined,
          hash: fingerprint,
          files: deps.filter((x) => x.startsWith('/')),
        });
        stats[side][type] = (stats[side][type] ?? 0) + 1;
      }
    }
  }
  // Promotion-only records in the local gallery have no slot in the Hobby draw.
  const supplements = [];
  for (const card of direct) {
    if (ids.has(card.id) || !card.frontUrl) continue;
    const key = card.id + '/front';
    const ref = quality.get(key);
    const images = [
      card.frontUrl,
      card.frontPrintUrl,
      card.galleryPreviewUrl,
      card.galleryTileUrl,
      card.masterUrl,
      card.inkMaskUrl,
    ].filter(Boolean);
    const invalid = images.filter((x) => !digest(x));
    supplements.push({
      key,
      name: card.name,
      type: card.imageKind,
      origin: card.id,
      pilot: false,
      simulated: false,
      group: 'gallery-only',
      issues: ref?.issues ?? [],
      quality: ref?.quality,
      press: ref?.press,
      invalid: invalid.length ? invalid : undefined,
      hash: hash(JSON.stringify([key, renderer, images.map(digest), ref?.press, ref?.issues])),
      files: images.filter((x) => x.startsWith('/')),
    });
  }
  const broken = [...rows, ...supplements].filter((x) => x.invalid || x.type === 'missing').length;
  const summary = {
    editions: ids.size,
    faces: rows.length,
    stats,
    groups: Object.keys(groups).length,
    unlisted,
    broken,
    possibleMismatch: rows.filter((x) => x.issues.includes('check-series-source')).length,
  };
  if (ids.size !== 12201 || rows.length !== 24402 || summary.groups !== 26 || unlisted.length !== 2)
    throw Error(JSON.stringify(summary));
  const proof = rows.filter((r) => r.pilot);
  if (proof.length !== seed.size * 2) throw Error('pilot set incomplete');
  const { reviewed } = await vite.ssrLoadModule('/scripts/reviews.ts');
  const decisions = reviewed(rows, folder + '/reviews.jsonl');
  const galleryOnly = reviewed(supplements, folder + '/reviews.jsonl');
  const unresolvedPrint = [...rows, ...supplements].filter(
    (r) => !r.simulated && r.press !== 'pass',
  ).length;
  Object.assign(summary, { galleryOnly, unresolvedPrint });
  const noMaster = rows.filter(
    (r) => r.type === 'physical-card' && !r.files.some((f) => f.includes('/masters/')),
  ).length;
  Object.assign(summary, { decisions, noMaster });
  const out = {
    summary,
    groups,
    renderer,
    modules,
    files: Object.fromEntries(files),
    rows,
    supplements,
  };
  writeFileSync(file + '.tmp', JSON.stringify(out));
  renameSync(file + '.tmp', file);
  console.log(JSON.stringify(summary));
  console.table(proof.map((x) => [x.key, x.type, x.issues.join(',')]));
  if (
    !baseline &&
    (broken || summary.possibleMismatch || rows.some((x) => x.issues.includes('check-identity')))
  )
    process.exitCode = 1;
  if (
    process.argv.includes('--strict') &&
    (unresolvedPrint ||
      galleryOnly.fix ||
      galleryOnly.pending ||
      decisions.fix ||
      decisions.pending ||
      decisions.simulated ||
      noMaster ||
      summary.stats.front['product-promotion'])
  ) {
    console.error('Release blocked: unresolved reviews or provisional artwork');
    process.exitCode = 1;
  }
} finally {
  await vite.close();
}
