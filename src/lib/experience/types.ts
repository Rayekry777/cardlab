export interface CardSideArt {
  source: string;
  sourceUrl?: string;
  originalUrl: string;
  scanUrl?: string;
  treatment: 'original' | 'ai-restored';
  publicDisplay: boolean;
  permissionReference?: string;
}

/** A committed display result. This layer never selects a card or changes its odds. */
export interface ExperienceCard {
  id: string;
  /** Present for a physical slot in an opening or for a selected copy in the room. */
  instance?: import('../card-instances').CardInstance;
  name: string;
  subtitle: string;
  number: string;
  frontUrl?: string;
  backUrl?: string;
  /** Inspection renders of the verified originals. */
  sourceId?: string;
  backSimulated?: boolean;
  masterUrl?: string;
  backMasterUrl?: string;
  layerPreviewUrl?: string;
  layerMasterUrl?: string;
  frontPrintUrl?: string;
  backPrintUrl?: string;
  thumbnailUrl?: string;
  galleryTileUrl?: string;
  backTileUrl?: string;
  /** A higher-density thumbnail of the same verified front. */
  galleryPreviewUrl?: string;
  /** The current front photograph already contains a reviewed fixed highlight. */
  photographedGlare?: boolean;
  backPhotographedGlare?: boolean;
  referenceOnly?: boolean;
  backReferenceOnly?: boolean;
  /** A different edition, shown only inside a labelled checklist record. */
  baseReference?: { thumbnailUrl: string; name: string; number: string };
  backThumbnailUrl?: string;
  backPreviewUrl?: string;
  frontArt?: CardSideArt;
  backArt?: CardSideArt;
  backWidth?: number;
  backHeight?: number;
  material: 'chrome' | 'refractor' | 'prism';
  accent?: string;
  finish?: import('../render/material').Finish;
  transform?: { x: number; y: number; zoom: number };
  layerUrl?: string;
  layerMask?: string;
  overlayUrl?: string;
  tier?: number;
  stamp?: string;
  foilMaskUrl?: string;
  /** A reviewed texture layer; it never replaces the original card image. */
  textureUrl?: string;
  /** Opaque ink / protected regions, white = suppress the dynamic foil. */
  inkMaskUrl?: string;
  derivedVisual?: boolean;
  sourceUrl?: string;
  imageKind?: string;
  team?: string;
  width?: number;
  height?: number;
}

export interface CollectionCard extends ExperienceCard {
  group: 'base' | 'special';
  team: string;
  owned: number;
  sourceUrl?: string;
}

export type ExperiencePhase = 'sealed' | 'tearing' | 'releasing' | 'spread';

export interface PackExperienceProps {
  cards: ExperienceCard[];
  /** Change only after the parent has committed another opening. */
  openingId: string;
  /** Absolute starting card in the current private-pack page. */
  slotOffset?: number;
  privateReplay?: import('./replay').PrivateReplay;
  packTitle?: string;
  wrapper?: { color: string; cover?: string };
  revealStyle?: 'classic' | 'flare' | 'quiet';
  disabled?: boolean;
  paused?: boolean;
  /** Restores a previously opened pack directly to its final layout. */
  initiallyOpened?: boolean;
  cardFaces?: readonly import('../domain').CardFaceState[];
  onturn?: (openingId: string, index: number) => void;
  /** Atomically records the tear. Cards appear only after this promise succeeds. */
  onopen?: (openingId: string) => Promise<void> | void;
  /** Parent preference; local audio can additionally be muted. */
  soundEnabled?: boolean;
  /** Full-viewport gesture stage; the parent owns navigation and audio controls. */
  immersive?: boolean;
  /** All committed cards are revealed; immersive mode also waits for their arrival. */
  oncomplete?: (openingId: string, openedByKeyboard: boolean) => void;
}
