import type { ExperienceCard } from '../experience/types';

// Small registered corrections live in print coordinates, never player IDs.
// A re-crop, replacement mask or new extraction retires the correction.
const plate = (path: string) =>
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 840" preserveAspectRatio="none">
       <defs><filter id="soft"><feGaussianBlur stdDeviation="1.1"/></filter></defs>
       <path d="${path}" fill="white" fill-rule="evenodd" filter="url(#soft)"/>
     </svg>`,
  );
const corrections = new Map([
  [
    'b0ecda37badf7863b24e0194bc859e3e0c2b635c50660adaa71d47b82d19fae5.png',
    {
      // Include the trailing hair and tattooed forearm. Remove the stands
      // between the dribble, the elbow and the shorts from the ink plate.
      keep: plate(
        'M209 109 Q197 90 221 73 L216 74 Q233 58 252 60 L249 57 Q277 53 294 62 L292 58 Q305 59 323 75 L316 66 Q331 76 337 89 L327 81 Q341 93 345 105 Q337 96 328 93 Q339 104 343 118 L333 108 Q336 116 336 121 L323 110 L326 119 L317 114 L303 97 L222 129 Z ' +
          'M218 363 L264 356 L280 388 L280 444 Q278 467 241 483 Q185 511 133 521 L107 485 Q137 493 181 458 L220 416 Z',
      ),
      cut: plate(
        'M0 0H600V840H0Z M134 524 Q182 518 242 486 Q280 468 282 449 L285 400 L295 427 L292 465 L278 478 L264 513 L248 523 L243 538 L225 545 L205 588 L202 636 L180 708 L176 734 L141 735 L85 699 L86 619 Q147 595 134 524 Z',
      ),
    },
  ],
  [
    '6f4f1c27b8abd97178d2d65f1a14b7716210eee27184d48051b2979bf27e74d3.png',
    {
      // Clear the small pocket between the beard and raised shoulder.
      keep: plate('M297 280 Q329 237 359 259 L372 305 L317 349 L287 342 Z'),
      cut: plate(
        'M0 0H600V840H0Z M192 275 L167 306 Q203 316 211 340 Q262 353 258 389 L270 378 L279 377 L283 318 L291 309 L286 291 L308 262 Q326 240 360 255 L344 193 L214 218 Z',
      ),
    },
  ],
]);
export function inkCorrection(mask?: string) {
  return mask ? corrections.get(mask.slice(mask.lastIndexOf('/') + 1)) : undefined;
}
export const finishes = [
  '印刷覆膜',
  '银折',
  '棱镜折',
  '波浪折',
  '金折',
  '超级折射',
  '碎冰',
] as const;
export type Finish = {
  kind: number;
  gloss: number;
  roughness: number;
  relief: number;
  depth: number;
  tint: string;
  /** Artwork treatment, applied only when a labelled parallel reuses another print. */
  negative?: boolean;
  /** Plating tint is independent of the embossed pattern (e.g. Gold Wave). */
  gold?: boolean;
};
const ink: Record<string, string> = {
  gold: '#efaf46',
  superfractor: '#ffd77e',
  blacklight: '#a389ff',
  raywave: '#c2d6ea',
  orangeade: '#fea849',
  blue: '#338dff',
  red: '#ff345a',
  teal: '#00dfcd',
  aqua: '#38cce5',
  magenta: '#ff42bf',
  orange: '#ff8930',
  purple: '#ac74ff',
  yellow: '#fce445',
  black: '#383547',
  green: '#26dd89',
};
// These seven values are also persisted by the studio. Keep the numeric ids stable.
const optics = [
  { gloss: 0.5, roughness: 0.54, relief: 0.1 },
  { gloss: 0.81, roughness: 0.26, relief: 0.21 },
  { gloss: 0.86, roughness: 0.23, relief: 0.53 },
  { gloss: 0.85, roughness: 0.28, relief: 0.46 },
  { gloss: 0.88, roughness: 0.3, relief: 0.35 },
  { gloss: 0.94, roughness: 0.19, relief: 0.71 },
  { gloss: 0.81, roughness: 0.39, relief: 0.57 },
];

export function materialOf(c: Pick<ExperienceCard, 'id' | 'material' | 'finish'>): Finish {
  if (c.finish) return c.finish;
  const parts = c.id.split(':')[0].split('-');
  const gold = parts.includes('gold');
  const negative = parts.includes('negative');
  const wave = parts.includes('wave') || parts.includes('raywave');
  const kind = parts.includes('superfractor')
    ? 5
    : parts.includes('frozenfractor') || parts.includes('speckle')
      ? 6
      : wave
        ? 3
        : gold
          ? 4
          : c.material === 'prism'
            ? 2
            : negative || c.material === 'refractor'
              ? 1
              : 0;
  return {
    kind,
    ...optics[kind],
    depth: 0,
    ...(gold && { gold }),
    ...(negative && { negative }),
    tint: negative ? '#dce3ee' : (parts.map((k) => ink[k]).find(Boolean) ?? '#c5defc'),
  };
}

/** Allocate for the visible print in physical pixels. Bound the *long* edge in
 * either orientation so landscape cards get the same detail/memory budget. */
export function opticalSize(width: number, aspect: number, density: number, level: number) {
  const budget = [0, 224, 480, 850, 1792][level] ?? 480;
  const scale = Math.min(Math.max(1, density), 3);
  const pixels = Math.max(1, Math.ceil(width * scale));
  const w = Math.max(1, Math.min(pixels, Math.floor(budget / Math.max(1, aspect))));
  return { w, h: Math.max(1, Math.round(w * aspect)) };
}
