import type { Plugin } from 'vite';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import type { CardSideArt, CollectionCard } from '../src/lib/experience/types';

type GalleryRecord = Partial<CollectionCard> & { source?: string; permissionReference?: string };
const galleryJson = /\/src\/lib\/data\/nba-(local|private|public)-art\.json$/;

function localPrint(
  root: string,
  kind: 'detail' | 'table' | 'tile',
  available: ReadonlyMap<string, string>,
  side?: string,
): string | undefined {
  const match = side?.match(/^\/previews\/nba-local\/([0-9a-f]{64})\.(?:jpeg|png|webp)$/);
  const poster =
    side && /^\/previews\/(topps-2025-26|topps-hobby-sheets)\/[a-z0-9._-]+$/i.test(side)
      ? join(root, 'static', side)
      : undefined;
  const key =
    match?.[1] ??
    (poster && existsSync(poster)
      ? createHash('sha256').update(readFileSync(poster)).digest('hex')
      : undefined);
  const print = key && available.get(key);
  return print && /^[0-9a-f]{64}$/.test(print)
    ? '/previews/nba-local/print/' + kind + '/' + print + '.webp'
    : undefined;
}

function localMask(root: string, url?: string) {
  const hash = url?.match(/^\/previews\/nba-local\/([a-f0-9]{64})\./)?.[1];
  const mask = '/previews/nba-local/masks/' + hash + '.png';
  return hash && existsSync(join(root, 'static', mask)) ? mask : undefined;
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
        const renders = join(root, 'static/previews/nba-local/print/index.json');
        const available = new Map<string, string>();
        if (!publicBuild) {
          this.addWatchFile(renders);
          if (existsSync(renders)) {
            const index: Record<string, string> = JSON.parse(readFileSync(renders, 'utf8'));
            for (const [hash, print] of Object.entries(index)) available.set(hash, print);
          }
        }
        const audit = join(root, 'docs', 'nba-art-quality.json');
        const glare = new Set<string>();
        if (!publicBuild && existsSync(audit)) {
          this.addWatchFile(audit);
          const { sides }: { sides: { side: string; glare: string; display?: { url: string } }[] } =
            JSON.parse(readFileSync(audit, 'utf8'));
          for (const side of sides) {
            if (side.glare === 'interfering' && side.display) glare.add(side.display.url);
          }
        }
        const hd = join(root, 'static/previews/nba-local/masters/index.json');
        if (!publicBuild) this.addWatchFile(hd);
        const masters: Record<string, { hash: string; face: string }> =
          !publicBuild && existsSync(hd) ? JSON.parse(readFileSync(hd, 'utf8')) : {};
        function master(url: string | undefined, id: string) {
          if (!url) return;
          const key =
            url.match(/\/([0-9a-f]{64})\./)?.[1] ??
            (url.startsWith('/previews/topps-') &&
            !url.includes('..') &&
            existsSync(join(root, 'static', url))
              ? createHash('sha256')
                  .update(readFileSync(join(root, 'static', url)))
                  .digest('hex')
              : '');
          const entry = masters[key];
          if (entry?.face === id && /^[a-f0-9]{64}$/.test(entry.hash))
            return '/previews/nba-local/masters/' + entry.hash + '.webp';
        }
        const cards = data.cards.map((sourceCard) => {
          const card = galleryDisplayRecord(sourceCard);
          if (publicBuild) return card;
          return {
            ...card,
            masterUrl: master(card.frontUrl, card.id + '/front'),
            backMasterUrl: master(card.backUrl, card.id + '/back'),
            inkMaskUrl: card.inkMaskUrl ?? localMask(root, card.frontUrl),
            photographedGlare: card.frontUrl && glare.has(card.frontUrl) ? true : undefined,
            backPhotographedGlare: card.backUrl && glare.has(card.backUrl) ? true : undefined,
            frontPrintUrl: localPrint(root, 'detail', available, card.frontUrl),
            backPrintUrl: localPrint(root, 'detail', available, card.backUrl),
            galleryPreviewUrl: localPrint(root, 'table', available, card.frontUrl),
            backPreviewUrl: localPrint(root, 'table', available, card.backUrl),
            galleryTileUrl: localPrint(root, 'tile', available, card.frontUrl),
            backTileUrl: localPrint(root, 'tile', available, card.backUrl),
          };
        });
        return { code: JSON.stringify({ cards }), map: null };
      },
    },
  };
}
