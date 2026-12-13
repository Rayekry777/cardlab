import { createServer } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const vite = await createServer({
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false },
});
try {
  const { createHobbyOpening, hobbyDatasetVersion } =
    await vite.ssrLoadModule('/src/lib/hobby/index.ts');
  const { cardInstanceAt } = await vite.ssrLoadModule('/src/lib/card-instances.ts');
  const hash = createHash('sha256');
  for (let i = 0; i < 5000; i++) {
    const o = createHobbyOpening({
      id: 'coverage',
      seed: 'normal-playback-' + i,
      createdAt: '2026-10-01',
    });
    hash.update(
      JSON.stringify(o.cards.map((c, slot) => [slot, c.id, cardInstanceAt(o, slot).serial?.label])),
    );
  }
  const digest = JSON.stringify({
    release: hobbyDatasetVersion,
    slots: 20000,
    sha256: hash.digest('hex'),
  });
  const path = 'tests/domain/official-replay.json';
  if (process.argv.includes('--baseline')) writeFileSync(path, digest + '\n', { flag: 'wx' });
  else if (JSON.stringify(JSON.parse(readFileSync(path, 'utf8'))) !== digest)
    throw Error('NBA 回放结果与基线不一致');
  console.log(digest);
} finally {
  await vite.close();
}
