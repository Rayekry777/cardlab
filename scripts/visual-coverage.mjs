import { createServer } from 'vite';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
const root = 'var/qa/showcase';
mkdirSync(root, { recursive: true });
const vite = await createServer({
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false },
});
try {
  const { createHobbyOpening, hobbyDatasetVersion } =
    await vite.ssrLoadModule('/src/lib/hobby/index.ts');
  const { displayCard, openingFace } = await vite.ssrLoadModule('/src/lib/nba-catalog.ts');
  const { initialReveal } = await vite.ssrLoadModule('/src/lib/experience/reveal.ts');
  const release = JSON.parse(readFileSync('src/lib/hobby/data/v1.json', 'utf8'));
  const blank = () => ({ total: 0, photo: 0, parallel: 0, template: 0, record: 0, placeholder: 0 });
  const groups = Object.fromEntries(
    Object.keys(release.groups).map((key) => [
      key,
      { ...blank(), missingMask: 0, missingSource: 0 },
    ]),
  );
  const checklist = blank(),
    sample = blank(),
    playerMasks = new Map(),
    gaps = [];
  function tally(counter, face) {
    const type = !face.frontUrl ? 'placeholder' : face.derivedVisual ? face.imageKind : 'photo';
    counter[type]++;
    counter.total++;
    return type;
  }
  for (const event of release.events) {
    const group = event.group;
    const rows = release.groups[group] ?? {};
    for (const [number, [name, team]] of Object.entries(rows)) {
      const id = event.id + ':' + number;
      const face = displayCard({
        id,
        name,
        number,
        team: team ?? '',
        material: 'prism',
        subtitle: event.label,
      });
      if (event.id === 'base' && face.frontUrl)
        playerMasks.set(name + '|' + team, !!face.inkMaskUrl);
      tally(checklist, face);
      if (['record', 'placeholder'].includes(tally(groups[group], face))) {
        const reason =
          playerMasks.get(name + '|' + team) === false ? 'missingMask' : 'missingSource';
        groups[group][reason]++;
        gaps.push({ id, group, reason });
      }
      for (const path of [face.frontUrl, face.inkMaskUrl, face.layerUrl, face.layerMask]) {
        if (path?.startsWith('/') && !existsSync('static' + path))
          throw Error('Missing file ' + path);
      }
    }
  }
  const visibleHistogram = Array(5).fill(0);
  let allOriginal = 0,
    allPictured = 0;
  for (let i = 0; i < 5000; i++) {
    const opening = createHobbyOpening({
      id: 'coverage',
      seed: 'normal-playback-' + i,
      createdAt: '2026-10-01',
    });
    const kinds = opening.cards.map((c) => tally(sample, displayCard(openingFace(c))));
    visibleHistogram[
      initialReveal(opening.cards, { threshold: 20, override: {} }).filter((f) => f === 'unseen')
        .length
    ]++;
    if (kinds.every((k) => k === 'photo')) allOriginal++;
    if (!kinds.includes('placeholder') && !kinds.includes('record')) allPictured++;
  }
  const report = {
    release: hobbyDatasetVersion,
    sample,
    allOriginal,
    allPictured,
    manualCardsPerPack: visibleHistogram,
    checklist,
    groups,
  };
  writeFileSync(root + '/coverage.json', JSON.stringify(report, null, 2));
  writeFileSync(root + '/gaps.json', JSON.stringify(gaps, null, 2));
  console.log({
    sample,
    allOriginal,
    allPictured,
    visibleHistogram,
    checklist,
    voices: groups.voices,
  });
} finally {
  await vite.close();
}
