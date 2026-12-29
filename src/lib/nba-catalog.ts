import type { CollectedCard, Opening, OpeningCard } from './domain';
import { materialOf } from './render/material';
import { revealTier, rules } from './experience/reveal';
import { seriesByVariant, simulated, stockFoil } from './cards/templates';
import { cardInstanceAt } from './card-instances';
import { checklistFace } from './experience/checklist-face';
import type { CardSideArt, CollectionCard, ExperienceCard } from './experience/types';
import { baseParallelIds, hobbyBaseCards, hobbyProduct } from './hobby';
import { withTemporarySides } from './cards/temporary';
import { referenceKey, checklist } from './cards/manifest';
import preview from './data/nba-private-art.json';
import cleared from './data/nba-public-art.json';

type Face = Pick<
  CollectionCard,
  | 'id'
  | 'name'
  | 'number'
  | 'team'
  | 'subtitle'
  | 'material'
  | 'frontUrl'
  | 'foilMaskUrl'
  | 'inkMaskUrl'
  | 'textureUrl'
  | 'backUrl'
  | 'masterUrl'
  | 'backMasterUrl'
  | 'frontPrintUrl'
  | 'backPrintUrl'
  | 'galleryTileUrl'
  | 'backTileUrl'
  | 'frontArt'
  | 'backArt'
  | 'backWidth'
  | 'backHeight'
  | 'backThumbnailUrl'
  | 'backPreviewUrl'
  | 'thumbnailUrl'
  | 'galleryPreviewUrl'
  | 'photographedGlare'
  | 'backPhotographedGlare'
  | 'referenceOnly'
  | 'backReferenceOnly'
  | 'baseReference'
  | 'sourceUrl'
  | 'imageKind'
  | 'width'
  | 'height'
> & { source?: string; permissionReference?: string };

// A fresh checkout can open the room before anyone imports a private scan.
const personal = import.meta.glob<{ cards: Face[] }>('./data/nba-local-art.json', {
  eager: true,
  import: 'default',
});
const faces = new Map<string, Face>();

function addAssets(cards: Face[], publicDisplay: boolean, imageKind: string): void {
  for (const asset of cards) {
    // Select each side separately. A licensed front and a local back can coexist.
    const card = faces.get(asset.id) ?? {
      id: asset.id,
      number: asset.number,
      name: asset.name,
      team: asset.team,
      material: asset.material,
      subtitle: asset.subtitle,
    };
    if (asset.frontUrl) {
      const provenance: CardSideArt = asset.frontArt ?? {
        source: asset.sourceUrl ?? asset.source ?? '',
        sourceUrl: asset.sourceUrl,
        originalUrl: asset.frontUrl,
        publicDisplay,
        treatment: 'original',
        permissionReference: asset.permissionReference,
      };
      Object.assign(card, {
        frontUrl: asset.frontUrl,
        masterUrl: asset.masterUrl,
        foilMaskUrl: asset.foilMaskUrl,
        inkMaskUrl: asset.inkMaskUrl,
        textureUrl: asset.textureUrl,
        frontPrintUrl: asset.frontPrintUrl,
        width: asset.width,
        height: asset.height,
        thumbnailUrl: asset.thumbnailUrl,
        galleryPreviewUrl: asset.galleryPreviewUrl,
        galleryTileUrl: asset.galleryTileUrl,
        photographedGlare: asset.photographedGlare,
        referenceOnly: asset.referenceOnly,
        imageKind,
        sourceUrl: provenance.sourceUrl,
        frontArt: provenance,
      });
    }
    if (asset.backUrl) {
      Object.assign(card, {
        backUrl: asset.backUrl,
        backMasterUrl: asset.backMasterUrl,
        backPrintUrl: asset.backPrintUrl,
        backWidth: asset.backWidth,
        backHeight: asset.backHeight,
        backThumbnailUrl: asset.backThumbnailUrl,
        backPreviewUrl: asset.backPreviewUrl,
        backTileUrl: asset.backTileUrl,
        backPhotographedGlare: asset.backPhotographedGlare,
        backReferenceOnly: asset.backReferenceOnly,
        backArt: asset.backArt,
      });
    }
    faces.set(asset.id, card);
  }
}

if (import.meta.env.MODE !== 'public') {
  addAssets(preview.cards as Face[], false, 'product-promotion');
  addAssets(personal['./data/nba-local-art.json']?.cards ?? [], false, 'physical-card');
}
addAssets(cleared.cards as Face[], true, 'physical-card');

const players = new Map<string, Face>();
const playerKey = (face: ExperienceCard) => face.name + '|' + face.team;
for (const face of faces.values())
  if (face.id.startsWith('base:') && face.frontUrl) players.set(playerKey(face), face);
// Catalogue rows without a team can only use a unique, exact name in Rock Stars.
const named = new Map<string, Face | null>();
const inserts = new Map<string, Face>();
const insertKey = referenceKey;
for (const base of players.values()) named.set(base.name, named.has(base.name) ? null : base);
for (const card of faces.values()) {
  const variant = card.id.split(':')[0];
  if (
    (seriesByVariant.get(variant) === variant || variant === 'base-card-image-variation') &&
    card.frontUrl
  )
    inserts.set(insertKey(card), card);
}
export function templateSource(card: ExperienceCard): ExperienceCard | undefined {
  const direct = players.get(playerKey(card));
  const group = seriesByVariant.get(card.id.split(':')[0]);
  if (group === 'base-cards')
    return players.get(playerKey(card))?.number === card.number ? direct : undefined;
  const seriesSource = inserts.get(insertKey(card));
  if (seriesSource) return seriesSource;
  if (group === 'base-card-variations') return undefined;
  if (group === 'rock-stars' && !card.team) {
    const base = named.get(card.name);
    if (base?.inkMaskUrl) return { ...base, team: card.team };
  }
  return direct;
}
// Keep original scan metadata separate from simulated visuals.
let updates = new Map<string, { art: ExperienceCard; front: boolean; back: boolean }>();
export async function localEditions() {
  if (import.meta.env.MODE === 'public') return;
  const { readLocal } = await import('./studio/store');
  const { renderDesign } = await import('./studio/project');
  const list = await readLocal<import('./studio/project').Design[]>('official-designs');
  updates = new Map(
    (list ?? []).map((item) => [
      item.id,
      {
        art: renderDesign(item),
        front: !!(item.aiLayers?.source || item.aiLayers?.background),
        back: !!item.back,
      },
    ]),
  );
}
export function displayCard(face: ExperienceCard): ExperienceCard {
  return withTemporarySides(resolveArtwork(face));
}
export function catalogProof(face: ExperienceCard) {
  return withTemporarySides(resolveArtwork(face, true));
}
function resolveArtwork(face: ExperienceCard, proof = false): ExperienceCard {
  const update = proof ? undefined : updates.get(face.id);
  const override = update?.art;
  const original = faces.get(face.id) ?? face;
  const actual =
    update?.back && override?.name === original.name && override?.number === original.number
      ? {
          ...original,
          backUrl: override.backUrl,
          backSimulated: true,
          backArt: undefined,
          backMasterUrl: undefined,
          backPrintUrl: undefined,
          backPreviewUrl: undefined,
          backTileUrl: undefined,
          backThumbnailUrl: override.backUrl,
          backWidth: undefined,
          backHeight: undefined,
        }
      : original;
  if (override && override.name === actual.name && override.number === actual.number) {
    if (actual.frontUrl && !update?.front)
      return {
        ...actual,
        finish: override.finish,
        inkMaskUrl: override.inkMaskUrl ?? actual.inkMaskUrl,
        foilMaskUrl: override.foilMaskUrl,
        textureUrl: override.textureUrl,
      };
    return {
      ...actual,
      ...override,
      frontPrintUrl: undefined,
      masterUrl: undefined,
      galleryPreviewUrl: undefined,
      galleryTileUrl: undefined,
      frontArt: undefined,
      sourceUrl: undefined,
      backUrl: actual.backUrl,
      backArt: actual.backArt,
      backWidth: actual.backWidth,
      backHeight: actual.backHeight,
      id: actual.id,
      subtitle: actual.subtitle,
      team: actual.team,
      derivedVisual: true,
      imageKind: 'template',
      thumbnailUrl: override.frontUrl,
    };
  }
  face = actual;
  if (face.frontUrl)
    return face.inkMaskUrl && !face.foilMaskUrl ? { ...face, foilMaskUrl: stockFoil } : face;
  return simulated(face, templateSource(face));
}
export function sampleCards(): ExperienceCard[] {
  const available = [...players.values()];
  const base = available.find((c) => c.id === 'base:52') ?? available[0];
  if (!base?.frontUrl) return [];
  const variants = available.filter((c) => c.inkMaskUrl);
  const cut = variants.find((c) => c.name === 'Stephen Curry') ?? variants[0];
  if (!cut) {
    // Optical swatches are never inserted into the collectible catalogue.
    return ['print', 'prism', 'wave', 'gold'].map((effect) => {
      const id = 'proof-' + effect;
      return {
        ...base,
        id,
        derivedVisual: true,
        imageKind: 'swatch',
        finish: materialOf({ id, material: effect === 'prism' ? 'prism' : 'chrome' }),
      };
    });
  }
  return [
    displayCard(base),
    simulated(
      {
        ...base,
        id: 'base-refractor-prism:' + base.number,
        frontUrl: undefined,
        frontArt: undefined,
        subtitle: 'Prism • 材质样张',
        material: 'prism',
      },
      base,
    ),
    ...['voices', 'signature-style-superfractor'].map((v, i) => ({
      ...simulated(
        {
          name: cut.name,
          team: cut.team,
          id: v + ':TEST',
          number: 'TEST',
          subtitle: i ? 'SIGNATURE  /  1 OF 1' : 'VOICES',
          material: 'prism',
        },
        cut,
      ),
      stamp: i ? '1/1' : undefined,
      tier: i ? 4 : 1,
    })),
  ];
}

function withBaseReference(face: Face): Face {
  if (face.frontUrl) return face;
  const variant = face.id.split(':')[0];
  if (!baseParallelIds.has(variant) || face.id !== variant + ':' + face.number) return face;
  const base = faces.get('base:' + face.number);
  if (!base?.thumbnailUrl || base.name !== face.name || base.team !== face.team) return face;
  return {
    ...face,
    baseReference: { thumbnailUrl: base.thumbnailUrl, name: base.name, number: base.number },
  };
}

function edition(card: {
  id: string;
  name: string;
  number: string;
  rarity: string;
  team?: string;
  materialId: string;
}): Face {
  return withBaseReference(faces.get(card.id) ?? checklistFace(card));
}

export function openingFace(card: OpeningCard): ExperienceCard {
  return edition(card);
}

export function openingFaces(opening: Opening): ExperienceCard[] {
  return opening.cards.map((card, index) => ({
    ...displayCard(openingFace(card)),
    instance: cardInstanceAt(opening, index),
    tier: revealTier(card.variantId, rules()),
  }));
}

/** History may include earlier rule versions; ownership follows the printed edition. */
export function roomEntries(holdings: CollectedCard[], simulate = false): CollectionCard[] {
  const entries = new Map<string, CollectionCard>();
  function add(face: Face, owned = 0): void {
    const current = entries.get(face.id);
    if (current) {
      current.owned += owned;
      return;
    }
    entries.set(face.id, {
      ...face,
      team: face.team,
      group: face.id.startsWith('base:') ? 'base' : 'special',
      owned,
    });
  }
  for (const card of hobbyBaseCards) add(edition(card));
  for (const face of faces.values()) add(withBaseReference(face));
  for (const item of holdings) {
    if (item.mode === 'real' && item.productId === hobbyProduct.id)
      add(edition(item.card), item.count);
  }
  if (simulate)
    for (const c of checklist()) {
      if (entries.has(c.id)) continue;
      entries.set(c.id, { ...c, group: c.id.startsWith('base:') ? 'base' : 'special', owned: 0 });
    }
  return [...entries.values()];
}
