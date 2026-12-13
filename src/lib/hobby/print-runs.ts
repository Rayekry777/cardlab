/** Exact 2025–26 Hobby event IDs and per-card print runs in the Topps product literature. */
const sellSheet = 'https://www.blowoutcards.net/images/ss/25tpchrBK.pdf';
const checklist = 'https://ripped.topps.com/topps-chrome-basketball-2025-26-checklist/';
const hobbyBox = 'https://uk.topps.com/products/2025-26-topps-chrome%C2%AE-basketball-hobby-box';

export interface PrintRun {
  count: number;
  sourceUrl: string;
  negative?: true;
}

const rules = new Map<string, PrintRun>();

function register(variantId: string, count: number, sourceUrl: string) {
  rules.set(variantId, { count, sourceUrl });
}

// Each row below is scoped to the series listed on that particular sell-sheet page.
// No color-based fallback: the exact series and finish must appear in a rule.
const commonColors = { blue: 150, green: 99, purple: 75, gold: 50, orange: 25, red: 5 };
const baseColors = {
  magenta: 399,
  teal: 299,
  yellow: 275,
  aqua: 199,
  ...commonColors,
  black: 10,
};
for (const [color, count] of Object.entries(baseColors))
  register(`base-refractor-${color}`, count, checklist);
for (const [color, count] of Object.entries({ ...commonColors, black: 10 }))
  register(`base-refractor-${color}-wave`, count, sellSheet + '#page=2');
register('base-superfractor', 1, checklist);
// The same-season Topps illustration of Jokić #25 shows the −5/0 foil stamp.
rules.set('base-frozenfractor', {
  count: 5,
  negative: true,
  sourceUrl: 'https://www.blowoutcards.net/images/ss/25tpchrBKbls.pdf#page=2',
});

const insertSeries = [
  'youthquake',
  'sleek-finishers',
  'destiny',
  'instinct',
  'voices',
  'loading',
  'generation-rising',
  'tall-tales',
  'clutch-gene',
  'x-s-and-whoa-s',
];
for (const series of insertSeries) {
  for (const [color, count] of Object.entries({ aqua: 199, ...commonColors }))
    register(`${series}-refractor-${color}`, count, sellSheet + '#page=3');
  register(`${series}-superfractor`, 1, sellSheet + '#page=3');
}

// Ultra Violet and Exposé are inconsistently named on page 4. The Topps guide
// separately identifies the Ultra Violet 1-of-1s in this release.
register(
  'ultra-violet-superfractor',
  1,
  'https://ripped.topps.com/how-to-collect-topps-chrome-basketball-guide/',
);
for (const series of ['rock-stars', 'lets-go', 'radiating-rookies', 'helix', 'finals'])
  register(`${series}-superfractor`, 1, sellSheet + '#page=4');
register('finals-refractor-gold', 50, sellSheet + '#page=4');

const buyback = 'https://ripped.topps.com/nba-mvp-buyback/';
for (const [color, count] of Object.entries({ green: 99, gold: 50, orange: 25, black: 10, red: 5 }))
  register(`base-card-image-variation-refractor-${color}-speckle`, count, buyback);
register('base-card-image-variation-superfractor', 1, buyback);

const autographSeries = [
  'topps-chrome-autographs',
  'sky-write-signatures',
  'topps-autograph-issue-rookies',
  'next-stop-signatures',
  'signature-style',
];
for (const series of autographSeries) {
  for (const [color, count] of Object.entries({ ...commonColors, black: 10 }))
    register(`${series}-refractor-${color}`, count, sellSheet + '#page=5');
  register(`${series}-superfractor`, 1, sellSheet + '#page=5');
}

// The official checklist assigns TCGL to RELIC and GLM to AUTOGRAPH RELIC.
register('gold-logoman', 4, hobbyBox);
register('gold-logoman-ii', 1, hobbyBox);

export function hobbyPrintRun(variantId: string): Readonly<PrintRun> | undefined {
  return rules.get(variantId);
}
