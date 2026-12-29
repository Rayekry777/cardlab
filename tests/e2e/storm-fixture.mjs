/**
 * One fixed private issue, using the real studio, persistence, wrappers and table.
 * Run only in a fresh Playwright context. The add-only transaction intentionally
 * fails if a workspace already exists. There is no test route in the app.
 * @typedef {import('@playwright/test').Page} Page
 * @typedef {import('../../src/lib/studio/project').Design} Design
 * @typedef {import('../../src/lib/issuance/engine').Batch} Batch
 */

/** The only horizontal print in the issue. Its reverse uses the normal portrait template. */
function landscape() {
  const front = `<svg xmlns="http://www.w3.org/2000/svg" width="980" height="700" viewBox="0 0 980 700">
    <defs>
      <linearGradient id="foil" x2=".9" y2="1">
        <stop stop-color="#fff2be"/><stop offset=".32" stop-color="#987645"/><stop offset=".67" stop-color="#f7dc96"/><stop offset="1" stop-color="#a67c3d"/>
      </linearGradient>
      <radialGradient id="ball" cx=".32" cy=".23" r=".8">
        <stop stop-color="#ffa453"/><stop offset=".7" stop-color="#cc572b"/><stop offset="1" stop-color="#78241d"/>
      </radialGradient>
    </defs>
    <rect width="980" height="700" fill="url(#foil)"/>
    <rect x="20" y="20" width="940" height="660" rx="10" fill="#102031"/>
    <g fill="none" stroke="#375267" stroke-width="4">
      <circle cx="325" cy="305" r="340"/><circle cx="325" cy="305" r="290"/>
      <path d="M20 110H390V495H20M20 302H960"/>
    </g>
    <g transform="translate(325 304) rotate(28)" stroke="#291a19" stroke-width="12">
      <circle r="230" fill="url(#ball)"/>
      <path d="M0-230V230M-230 0H230M-135-185Q50 0-135 185M135-185Q-50 0 135 185" fill="none"/>
    </g>
    <g font-family="Arial,sans-serif" fill="url(#foil)" font-weight="700">
      <text x="651" y="132" font-size="27" letter-spacing="6">CARDLAB</text>
      <text x="640" y="400" font-size="228">02</text>
      <text x="650" y="470" font-size="32" letter-spacing="4">LIMITED</text>
      <path d="M58 566H922V570H58Z"/>
      <text x="58" y="640" font-size="54" letter-spacing="5">HALF COURT</text>
      <text x="730" y="635" font-size="24" letter-spacing="4">GOLD</text>
    </g>
  </svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(front);
}

/** @param {'classic'|'quiet'|'flare'} show @param {boolean} legendary @param {boolean} crossPage */
function issue(show, legendary, crossPage) {
  const id = 'storm-opening';
  const created = 1750000000000;
  const tiers = [0, 2, 3, legendary ? 4 : 1];
  /** @type {Design[]} */
  const published = tiers.map((tier, n) => {
    const tint = ['#b8cde0', '#d3a453', '#b5cae0', '#adc7cf'][n];
    return {
      id: 'storm-' + n,
      name: ['Night Shift', 'Half Court', 'Ink Session', legendary ? 'One of One' : 'Prism'][n],
      number: '0' + (n + 1),
      caption: ['BASE', 'LIMITED', 'AUTOGRAPH', legendary ? 'MASTER' : 'REFRACTOR'][n],
      tier,
      series: [0, 0, 5, 13][n],
      color: tint,
      version: 1,
      updated: created,
      labelY: 0,
      x: 0,
      y: 0,
      zoom: 1,
      layered: false,
      locked: true,
      label: n !== 1,
      ...(n === 1 ? { source: landscape() } : {}),
      finish: {
        kind: [0, 4, 1, legendary ? 5 : 2][n],
        gloss: 0.94,
        roughness: 0.28,
        relief: 0.5,
        depth: 0.6,
        tint,
      },
      group: 'slot-' + n,
      weight: 1,
      supply: tier === 2 ? 5 : tier === 4 ? 1 : 0,
    };
  });
  const pool = published.map(({ id, group, weight, supply, tier }) => ({
    id,
    group,
    weight,
    supply,
    tier,
  }));
  /** @type {Batch} */
  const batch = {
    id,
    created,
    pool,
    opened: 0,
    misses: 0,
    rules: {
      name: 'STORM SERIES',
      color: '#233749',
      show,
      finite: true,
      cases: 1,
      boxes: 1,
      perBox: 1,
      unique: true,
      guarantee: '',
      window: 0,
      slots: pool.map(({ group }) => ({ group, count: 1 })),
    },
    schedule: [
      pool.map(({ id, tier, supply }) => ({
        id,
        tier,
        ...(supply ? { serial: 1, run: supply } : {}),
      })),
    ],
  };
  if (crossPage) {
    // A second copy of the wide edition belongs to a different absolute slot,
    // even though the displayed table starts numbering its cards at zero again.
    batch.rules.unique = false;
    batch.rules.slots.push({ group: pool[1].group, count: 1 });
    batch.schedule[0].push({ ...batch.schedule[0][1], serial: 2 });
  }
  return { version: 1, data: { projects: [], published, batches: [batch], events: [] } };
}

/**
 * @param {Page} page
 * @param {{show?:'classic'|'quiet'|'flare',legendary?:boolean,crossPage?:boolean}} [options]
 */
export async function stormPack(
  page,
  { show = 'classic', legendary = false, crossPage = false } = {},
) {
  await page.goto('/studio/?tab=collection');
  await page.getByRole('heading', { name: '私人发行' }).waitFor();
  await page.evaluate(
    (snapshot) =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('cardlab-v1');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('studio', 'readwrite');
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
          tx.oncomplete = () => {
            db.close();
            resolve(true);
          };
          const store = tx.objectStore('studio');
          store.add(snapshot, 'workspace');
          store.add(snapshot.version, 'revision');
        };
      }),
    issue(show, legendary, crossPage),
  );
  await page.reload();
  await page.getByRole('button', { name: '开一包', exact: true }).click();
  const stage = page.locator('.experience.immersive');
  await stage.locator('.grab-zone').waitFor();
  return stage;
}
