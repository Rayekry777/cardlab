import { createServer } from 'vite';

// Use the same release, event sampler and edition resolver used by the local table.
const vite = await createServer({
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false },
});
try {
  const { createHobbyOpening, hobbyDatasetVersion } =
    await vite.ssrLoadModule('/src/lib/hobby/index.ts');
  const { openingFace } = await vite.ssrLoadModule('/src/lib/nba-catalog.ts');
  const sample = 5_000;
  const missing = new Map();
  let cards = 0,
    pictured = 0,
    allPictured = 0;
  for (let i = 0; i < sample; i++) {
    const opening = createHobbyOpening({
      id: 'coverage',
      seed: 'normal-playback-' + i,
      createdAt: '2026-10-01',
    });
    let complete = true;
    for (const draw of opening.cards) {
      cards++;
      if (openingFace(draw).frontUrl) pictured++;
      else {
        complete = false;
        missing.set(draw.variantId, (missing.get(draw.variantId) ?? 0) + 1);
      }
    }
    if (complete) allPictured++;
  }
  console.log(
    JSON.stringify(
      {
        release: hobbyDatasetVersion,
        sample,
        cards,
        pictured,
        allPictured,
        mostFrequentMissing: [...missing]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10)
          .map(([variant, count]) => ({ variant, count })),
      },
      null,
      2,
    ),
  );
} finally {
  await vite.close();
}
