/** A provenance label is independent of whether a rule can be executed. */
export type ProbabilityBasis = 'official' | 'estimated' | 'assumed' | 'mixed';
export type OpeningMode = 'demo' | 'real';
export type CardCategory = 'kpop' | 'pokemon' | 'basketball' | 'football';

export interface Product {
  id: string;
  name: string;
  category: CardCategory;
  brand: string;
  series: string;
  language: string;
  market: string;
  /** Exact packaging/SKU identity; rules never combine different packaging. */
  packaging: string;
  packSize: number;
  description?: string;
  season?: string;
  cardsPerBox?: number;
  packsPerBox?: number;
  baseSetCount?: number;
  demo?: boolean;
}

export interface Material {
  id: string;
  name: string;
  effect: 'matte' | 'foil' | 'holo' | 'prism';
  colors?: string[];
  maskUrl?: string;
  textureUrl?: string;
}

export type ImageKind = 'real-scan' | 'derived-visual' | 'original-demo';
export interface ImageAsset {
  id: string;
  url: string;
  sourceUrl: string;
  usageBasis: 'permission' | 'license' | 'original' | 'unknown' | 'quarantine';
  rightsCleared: boolean;
  sha256: string;
  kind: ImageKind;
  derivedFrom?: string;
}

export interface Card {
  id: string;
  name: string;
  number: string;
  rarity: string;
  materialId: string;
  variantId: string;
  artworkKey: string;
  imageAssetId?: string;
  backImageAssetId?: string;
  imageKind?: ImageKind;
  artworkEvidenceIds?: string[];
  imageUrl?: string;
  backImageUrl?: string;
  description?: string;
  /** Values are printed checklist metadata, including historical team names. */
  team?: string;
  rookie?: boolean;
  /** Topps lists odds but does not name the cards in this group. */
  identityUnlisted?: boolean;
}

export interface Evidence {
  id: string;
  title: string;
  url?: string;
  publisher?: string;
  type: 'official' | 'empirical' | 'assumption';
  retrievedAt?: string;
  excerpt?: string;
  /** Evidence must be verified against a traceable source to enable real data. */
  reviewStatus?: 'verified' | 'unverified' | 'quarantine';
  productId?: string;
  packaging?: string;
  event?:
    | 'card-per-slot'
    | 'category-per-slot'
    | 'pack-structure'
    | 'artwork-sharing'
    | 'model-assumption';
}

export interface CategoryRule {
  id: string;
  label: string;
  cardIds: string[];
  /** Probability of this category in this slot, not a per-pack marginal rate. */
  probability: number;
  evidenceIds: string[];
  withinCategory: 'uniform-assumption';
}

export interface SlotRule {
  id: string;
  label: string;
  count: number;
  /** Independent draws with replacement; weights are relative within this slot. */
  semantics: 'weighted-card-per-slot';
  entries: { cardId: string; weight: number }[];
  basis: ProbabilityBasis;
  evidenceIds: string[];
  categoryRules?: CategoryRule[];
}

export interface DatasetRules {
  modelVersion: string;
  kind: 'slot-weighted' | 'builtin-hobby-reference';
  /** Only independent packs are modeled; this does not model box guarantees. */
  independentPacks: true;
  slots: SlotRule[];
}

export interface DatasetCoverage {
  cardsComplete: boolean;
  materialsComplete: boolean;
  packRulesComplete: boolean;
  probabilitiesComplete: boolean;
  rightsCleared: boolean;
}

export interface ProductDataset {
  schemaVersion: 1;
  mode: OpeningMode;
  version: string;
  product: Product;
  cards: Card[];
  materials: Material[];
  imageAssets: ImageAsset[];
  rules: DatasetRules;
  evidence: Evidence[];
  coverage: DatasetCoverage;
  /** Preview artwork and public publication are separate scopes. */
  preview?: {
    privateOnly: true;
    publicReuseCleared: false;
    artwork: 'publisher-promotional';
    probabilities: 'visual-demo';
    back: 'generic-original';
    sourceManifestUrl: string;
  };
}

export interface OpeningCard extends Card {
  material: Material;
  slotId: string;
}

export interface Opening {
  id: string;
  productId: string;
  datasetVersion: string;
  modelVersion: string;
  seed: string;
  createdAt: string;
  cards: OpeningCard[];
  mode: OpeningMode;
  /** Retains exact evidence and rules even after the live catalog changes. */
  datasetSnapshot: ProductDataset;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export interface ReleaseReadiness {
  ready: boolean;
  reasons: string[];
}

export interface GenerateOpeningOptions {
  seed?: string;
  id?: string;
  mode?: OpeningMode;
  createdAt?: string;
}

export interface CollectedCard {
  key: string;
  mode: OpeningMode;
  productId: string;
  datasetVersion: string;
  card: OpeningCard;
  count: number;
  firstOpenedAt: string;
  lastOpenedAt: string;
}

export interface CollectionArchive {
  schemaVersion: 1;
  exportedAt: string;
  /** Collection totals are derived from openings, never trusted from import. */
  openings: Opening[];
}

export interface ImportResult {
  imported: number;
  skipped: number;
}
/** Current presentation of one physical slot, independent of its identity and holdings. */
export type CardFaceState = 'unseen' | 'front' | 'back';
