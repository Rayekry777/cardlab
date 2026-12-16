import { it, expect } from 'vitest';
import { createServer, type RequestListener } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { reviewPlugin } from '../../scripts/reviews';
import type { ViteDevServer } from 'vite';

it('persists decisions locally, rejects stale revisions, wrong origin and unsupported states', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cardlab-proof-'));
  const folder = join(root, 'var/cardlab/audit');
  mkdirSync(folder, { recursive: true });
  const front = { key: 'test/front', hash: 'f' };
  writeFileSync(
    join(folder, 'current.json'),
    JSON.stringify({ rows: [front], supplements: [{ key: 'promotion/front', hash: 'test' }] }),
  );
  const server = createServer();
  const configure = reviewPlugin().configureServer;
  if (typeof configure !== 'function') throw Error('development middleware missing');
  const vite = {
    config: { root, mode: 'development' },
    middlewares: {
      use: (_path: string, handler: RequestListener) => server.on('request', handler),
    },
  };
  await Reflect.apply(configure, {}, [vite as unknown as ViteDevServer]);
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('listen');
    const url = 'http://127.0.0.1:' + address.port;
    const body = {
      ...front,
      previous: null,
      reviewer: 'fixture',
      state: 'fix',
      note: 'lower edge',
    };
    const post = (data: object, origin = url) =>
      fetch(url, {
        method: 'POST',
        headers: { origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
    expect((await post(body, 'https://example.invalid')).status).toBe(403);
    expect((await post({ ...body, hash: 'changed' })).status).toBe(409);
    expect((await post({ ...body, note: '' })).status).toBe(400);
    expect((await post({ ...body, state: 'publish' })).status).toBe(400);
    const first = await post(body);
    expect(first.status).toBe(200);
    expect((await post(body)).status).toBe(409);
    const rows = await (await fetch(url)).json();
    expect(rows).toHaveLength(2);
    expect(rows[0].decision.note).toBe('lower edge');
    expect(rows[1].decision).toBeUndefined();
    expect((await post({ ...body, state: 'accepted', previous: rows[0].decision.at })).status).toBe(
      200,
    );
  } finally {
    server.close();
    server.closeAllConnections();
    rmSync(root, { recursive: true, force: true });
  }
});
