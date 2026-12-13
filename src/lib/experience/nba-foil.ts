/** Printed face coordinates are in percent. Foil is strongest on the stock
 * border and reviewed insert panels. The protected player/name/ink area stays clear.
 * Generic cards use reflected light on their perimeter only. */
const frame = 'M2 4H72V7H16Q9 7 9 15V73L3 79V9Q3 5 7 5Z M95 12H98V83L95 85Z M4 96H94L96 93H8Z';
const corners = 'M2 2H24L18 6H6V24H2z M98 98H76L82 94H94V76H98z';
// Fixed printed features shared across the ordinary insert set. Restrict the
// highlights to cabinet bevels, page edges and perimeter ornament, away from portraits.
const stockPanels: Record<string, string> = {
  'clutch-gene': 'M77 27H88L94 34V69L88 74H77V72H86L91 67V35L87 30H77Z M6 39H9V68H6Z',
  'tall-tales': 'M4 4H96V5.6H4Z M5 90H26V92H5Z M94 11H96V88H94Z',
  loading:
    'M4 5H7V21L13 27V70L6 87V95H3V86L10 69V28L4 22Z M94 5H97V22L91 29V69L97 86V95H94V87L88 70V28L94 21Z M17 77H83L84 79H16Z',
  'generation-rising': 'M3 84L6 82V91L17 88L4 96Z M4 98L29 89L9 98Z M93 6L97 4V28L94 31Z',
  'sleek-finishers': 'M3 88Q4 74 25 57Q9 75 7 88Z M89 33L97 26V30L88 37Z M3 96H19V98H3Z',
  destiny:
    'M4 12L8 9L11 12L8 15Z M5 48L9 45L12 48L9 51Z M89 67L93 64L96 67L93 71Z M90 91L94 87L97 91L94 94Z M5 92L9 88L13 92L9 96Z',
  instinct: 'M94 16L97 12L93 25L90 27Z M4 81L9 76L6 86L3 89Z M4 96H24L20 98H4Z',
  youthquake: 'M21 8H24V17H21Z M24 7H72V9H24Z M74 8H77V17H74Z M94 25L97 21V39L94 42Z',
};
const foilPanels: Record<string, string> = {
  'base-refractor-prism:52':
    'M1 1H40L32 2.5H13L2.5 4V71L1 78Z M93 2H99V98H82L84 95H96V8H93Z M1 97H63V99H1Z',
  'go-time:GT-20': 'M2 2H30L2 33z M98 33V65L72 79z',
  'serenity:SY-8': 'M3 19H17L21 69H4z M88 20H97V68H86z',
  'ball-of-duty-refractor-blue:BD-11': 'M2 24L21 18L18 62L3 69z M83 20L98 24V63L88 58z',
  'helix-superfractor:H-13':
    'M2 12Q19 0 35 9L30 16Q12 10 2 32z M76 9L96 6V17L81 28z M2 47L20 27L29 27L3 61z',
  'clutch-gene:CG-2': 'M19 13H28V76L19 68z M81 20L93 29V71L83 79z',
  'tall-tales-superfractor:TT-16': corners + ' M3 34L8 29V77L3 83z',
  'promo-future-stars-unidentified-parallel:FS-CF': corners,
  'promo-stratospheric-unidentified-parallel:SM-CA': corners,
  'sky-write-signatures-refractor-black:SWS-VW': 'M3 21L30 17L24 25L3 32z M72 40L98 28V38L78 47z',
};

function makeMask(panel: string): string {
  // Feather the transition from chrome plating into printed ink. In particular a
  // broad reflected strip must not turn into a hard rectangular overlay on faces.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none">
    <defs>
      <linearGradient id="edge"><stop stop-color="white" stop-opacity=".86"/><stop offset=".08" stop-color="white" stop-opacity=".63"/><stop offset=".16" stop-color="white" stop-opacity=".17"/><stop offset=".28" stop-color="white" stop-opacity="0"/><stop offset=".75" stop-color="white" stop-opacity="0"/><stop offset=".91" stop-color="white" stop-opacity=".24"/><stop offset="1" stop-color="white" stop-opacity=".72"/></linearGradient>
      <linearGradient id="cap" x2="0" y2="1"><stop stop-color="white" stop-opacity=".79"/><stop offset=".1" stop-color="white" stop-opacity=".09"/><stop offset=".17" stop-color="white" stop-opacity="0"/><stop offset=".9" stop-color="white" stop-opacity="0"/><stop offset="1" stop-color="white" stop-opacity=".44"/></linearGradient>
    </defs><path fill="url(#edge)" d="M0 0H100V100H0Z"/><path fill="url(#cap)" d="M0 0H100V100H0Z"/><path fill="white" fill-opacity=".6" d="${panel}"/></svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

const stockMask = makeMask(frame);
const insertMask = makeMask(corners);
const reviewedMasks = new Map(Object.entries(foilPanels).map(([id, path]) => [id, makeMask(path)]));
const insertStocks = new Map(
  Object.entries(stockPanels).map(([set, path]) => [set, makeMask(path)]),
);

export function nbaFoilMask(id: string): string {
  return (
    reviewedMasks.get(id) ??
    insertStocks.get(id.split(':')[0]) ??
    (id.startsWith('base') ? stockMask : insertMask)
  );
}
