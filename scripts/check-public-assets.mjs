import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const json = async (file) => JSON.parse(await readFile(join(root, file), 'utf8'));
const checklist = await json(
  'static/data/candidates/topps-chrome-basketball-2025-26-base-checklist.json',
);
const { cards } = await json('src/lib/data/nba-public-art.json');
const numbers = new Map(checklist.cards.map((card) => [card.number, card]));
const verified = new Set();
const hashes = new Set();
const urls = new Set();

async function verifyAsset(cardId, url, hash) {
  if (
    !/^\/nba-art\/[a-f0-9]{64}\.(?:jpeg|png|webp)$/.test(url) ||
    !url.startsWith('/nba-art/' + hash + '.')
  ) {
    throw new Error('Invalid gallery image path for ' + cardId);
  }
  const bytes = await readFile(join(root, 'static', url.slice(1)));
  if (createHash('sha256').update(bytes).digest('hex') !== hash) {
    throw new Error('Gallery image hash mismatch for ' + cardId);
  }
  urls.add(url.slice(1));
}

const editions = new Set();
for (const card of cards) {
  if (editions.has(card.id) || (!card.frontUrl && !card.backUrl)) {
    throw new Error('Duplicate or unpictured public edition: ' + card.id);
  }
  editions.add(card.id);
  for (const side of ['front', 'back']) {
    const front = side === 'front';
    const url = card[side + 'Url'];
    const hash = front ? card.sha256 : card.backSha256;
    const small = front ? card.thumbnailUrl : card.backThumbnailUrl;
    const smallHash = front ? card.thumbnailSha256 : card.backThumbnailSha256;
    // Gallery exports preceding dual-side support stored the front's grant on the edition.
    const art =
      card[side + 'Art'] ??
      (front && url
        ? {
            permissionReference: card.permissionReference,
            sourceUrl: card.sourceUrl,
            source: card.sourceUrl,
            publicDisplay: true,
            treatment: 'original',
            originalUrl: url,
          }
        : undefined);
    if (!url) {
      if (art || hash || small || smallHash)
        throw new Error('Incomplete ' + side + ' for ' + card.id);
      continue;
    }
    if (
      hashes.has(hash) ||
      !art?.permissionReference?.trim() ||
      art.publicDisplay !== true ||
      art.treatment !== 'original' ||
      art.originalUrl !== url ||
      !/^https:\/\//.test(art.sourceUrl) ||
      art.source !== art.sourceUrl ||
      (front &&
        (card.sourceUrl !== art.sourceUrl || card.permissionReference !== art.permissionReference))
    ) {
      throw new Error('Invalid ' + side + ' provenance for ' + card.id);
    }
    hashes.add(hash);
    await verifyAsset(card.id, url, hash);
    await verifyAsset(card.id, small, smallHash);
  }
  if (card.id.startsWith('base:')) {
    const entry = numbers.get(card.number);
    if (
      !entry ||
      card.id !== 'base:' + entry.number ||
      card.name !== entry.name ||
      card.team !== entry.team
    ) {
      throw new Error('Base identity mismatch for ' + card.id);
    }
    if (card.frontUrl) verified.add(card.number);
  }
}
if (verified.size !== 299 || numbers.size !== 299 || numbers.has('226')) {
  console.error(
    'Public NBA gallery: ' +
      verified.size +
      '/299 cleared base fronts. See docs/nba-base-artwork.csv.',
  );
  process.exitCode = 1;
} else if (process.argv.includes('--build')) {
  // Only the exact reviewed assets enter the public bundle. Old or private media can stay in the checkout.
  const staging = await mkdtemp(join(tmpdir(), 'cardlab-public-'));
  try {
    const publicFiles = [
      'textures/cardlab-border-foil-mask.svg',
      'textures/cardlab-demo-foil-mask.svg',
      'textures/cardlab-prism-facets.svg',
      'textures/cardlab-court-emboss.svg',
      'textures/cardlab-record-ball.svg',
      'favicon.svg',
      '_headers',
      'previews/cardlab-preview-back.svg',
      'data/current.json',
      'data/hobby/evidence-v1.json',
      ...urls,
    ];
    for (const path of publicFiles) {
      const dest = join(staging, path);
      await mkdir(dirname(dest), { recursive: true });
      await cp(join(root, 'static', path), dest);
    }
    const build = spawnSync(
      process.execPath,
      ['node_modules/vite/bin/vite.js', 'build', '--mode', 'public'],
      {
        cwd: root,
        stdio: 'inherit',
        env: { ...process.env, CARDLAB_PUBLIC_ASSETS: staging },
      },
    );
    if (build.error) throw build.error;
    process.exitCode = build.status ?? 1;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
} else console.log('Public NBA gallery: 299/299 verified fronts.');
