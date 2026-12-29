import type { Plugin } from 'vite';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import type { CardSideArt, CollectionCard } from '../src/lib/experience/types';

type GalleryRecord = Partial<CollectionCard> & { source?: string; permissionReference?: string };
const galleryJson = /\/src\/lib\/data\/nba-(local|private|public)-art\.json$/;

const digest = /^[0-9a-f]{64}$/;
const localRoot = '/previews/nba-local/';
type Bundle = { face: string; geometry: string; master: string; print: string; mask?: string };
type QualitySide = { display?: { url: string }; glare?: string; issues?: string[] };
const glareIssues = new Set([
  'fixed-glare-on-print',
  'fixed-glare',
  'fixed-foil-colored-reflection',
  'fixed-rainbow-reflection',
  'fixed-color-reflections-on-foil',
  'fixed-highlight-on-beard',
  'edge-reflection',
  'reflected-surroundings',
]);

function sourceKey(root: string, side?: string) {
  const match = side?.match(/^\/previews\/nba-local\/([0-9a-f]{64})\.(?:jpeg|png|webp)$/);
  if (match) return match[1];
  if (!side || !/^\/previews\/(topps-2025-26|topps-hobby-sheets)\/[a-z0-9._-]+$/i.test(side))
    return;
  const poster = join(root, 'static', side);
  return existsSync(poster)
    ? createHash('sha256').update(readFileSync(poster)).digest('hex')
    : undefined;
}

function displaySide(art?: CardSideArt): CardSideArt | undefined {
  if (!art) return undefined;
  const { source, sourceUrl, originalUrl, scanUrl, treatment, publicDisplay, permissionReference } =
    art;
  return {
    source,
    sourceUrl,
    originalUrl,
    ...(treatment === 'ai-restored' && scanUrl && { scanUrl }),
    treatment,
    publicDisplay,
    permissionReference,
  };
}

export function galleryDisplayRecord(card: GalleryRecord) {
  return {
    id: card.id,
    number: card.number,
    name: card.name,
    team: card.team,
    subtitle: card.subtitle,
    material: card.material,
    frontUrl: card.frontUrl,
    foilMaskUrl: card.foilMaskUrl,
    inkMaskUrl: card.inkMaskUrl,
    textureUrl: card.textureUrl,
    thumbnailUrl: card.thumbnailUrl,
    width: card.width,
    height: card.height,
    backUrl: card.backUrl,
    backThumbnailUrl: card.backThumbnailUrl,
    backWidth: card.backWidth,
    backHeight: card.backHeight,
    frontArt: displaySide(card.frontArt),
    backArt: displaySide(card.backArt),
    // Pre-dual-side records keep the front's provenance on the edition.
    ...(!card.frontArt && {
      source: card.source,
      sourceUrl: card.sourceUrl,
      permissionReference: card.permissionReference,
    }),
  };
}

/** Resolve a single generation per side. Never pair a corrected master with a source-space mask. */
export function localGallery(root: string, cards: GalleryRecord[], watch: (path: string) => void) {
  function read<T>(relative: string, empty: T): T {
    const path = join(root, relative);
    watch(path);
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : empty;
  }
  const base = 'static' + localRoot;
  const active = read<{ version: number; faces: Record<string, Bundle> }>(
    base + 'render-index.json',
    { version: 1, faces: {} },
  );
  if (active.version !== 1 || !active.faces) throw Error('Invalid local render index');
  const print = read<Record<string, string>>(base + 'print/index.json', {});
  const hd = read<Record<string, { hash: string; face: string }>>(base + 'masters/index.json', {});
  const audit = read<{ sides: QualitySide[] }>('docs/nba-art-quality.json', { sides: [] });
  const glare = new Set<string>();
  const reference = new Set<string>();
  for (const side of audit.sides) {
    if (
      side.display &&
      side.issues?.some((issue) =>
        ['short-edge-below-target', 'seller-watermark', 'support-on-lower-edge'].includes(issue),
      )
    )
      reference.add(side.display.url);
    if (
      side.display &&
      (side.glare === 'interfering' || side.issues?.some((issue) => glareIssues.has(issue)))
    ) {
      glare.add(side.display.url);
    }
  }
  function resolveSide(url: string | undefined, id: string) {
    const key = sourceKey(root, url);
    if (!key) return {};
    const entry = active.faces[key];
    if (
      entry &&
      (entry.face !== id ||
        !digest.test(entry.print) ||
        !digest.test(entry.geometry) ||
        !digest.test(entry.master) ||
        (entry.mask !== undefined && !digest.test(entry.mask)))
    ) {
      throw Error('Invalid render bundle for ' + id);
    }
    const name = entry?.print ?? print[key];
    const hash = entry?.master ?? (hd[key]?.face === id ? hd[key].hash : undefined);
    const mask = entry ? entry.mask : url?.startsWith(localRoot) ? key : undefined;
    function image(kind: 'detail' | 'table' | 'tile') {
      return name && digest.test(name)
        ? localRoot + 'print/' + kind + '/' + name + '.webp'
        : undefined;
    }
    const maskUrl = mask ? localRoot + 'masks/' + mask + '.png' : undefined;
    return {
      detail: image('detail'),
      table: image('table'),
      tile: image('tile'),
      master: hash && digest.test(hash) ? localRoot + 'masters/' + hash + '.webp' : undefined,
      mask: maskUrl && existsSync(join(root, 'static', maskUrl)) ? maskUrl : undefined,
      glare: url && glare.has(url) ? true : undefined,
      reference: url && reference.has(url) ? true : undefined,
    };
  }
  return cards.map((source) => {
    const card = galleryDisplayRecord(source);
    const front = resolveSide(card.frontUrl, card.id + '/front');
    const back = resolveSide(card.backUrl, card.id + '/back');
    return {
      ...card,
      masterUrl: front.master,
      backMasterUrl: back.master,
      inkMaskUrl: card.inkMaskUrl ?? front.mask,
      photographedGlare: front.glare,
      backPhotographedGlare: back.glare,
      referenceOnly: front.reference,
      backReferenceOnly: back.reference,
      frontPrintUrl: front.detail,
      backPrintUrl: back.detail,
      galleryPreviewUrl: front.table,
      backPreviewUrl: back.table,
      galleryTileUrl: front.tile,
      backTileUrl: back.tile,
    };
  });
}

/** Keep the reviewed disk manifests intact while limiting the data shipped in a JS module. */
export function galleryDisplayPlugin(): Plugin {
  let publicBuild = false;
  let root = '';
  return {
    name: 'cardlab-gallery-display',
    enforce: 'pre',
    configResolved(config) {
      publicBuild = config.mode === 'public';
      root = config.root;
    },
    transform: {
      filter: { id: galleryJson },
      handler(source, id) {
        if (publicBuild && !id.endsWith('nba-public-art.json')) {
          return { code: '{"cards":[]}', map: null };
        }
        const data: { cards: GalleryRecord[] } = JSON.parse(source);
        const cards = publicBuild
          ? data.cards.map(galleryDisplayRecord)
          : localGallery(root, data.cards, (path) => this.addWatchFile(path));
        return { code: JSON.stringify({ cards }), map: null };
      },
    },
  };
}
