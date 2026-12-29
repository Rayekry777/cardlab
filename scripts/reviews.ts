import { existsSync, readFileSync, appendFileSync, statSync } from 'node:fs';
import type { Plugin } from 'vite';
import { join } from 'node:path';
export type Decision = {
  key: string;
  hash: string;
  state: 'accepted' | 'fix';
  reviewer: string;
  note: string;
  at: string;
};
export type AuditRow = {
  key: string;
  hash: string;
  group: string;
  name: string;
  type: string;
  origin: string | null;
  simulated: boolean;
  issues: string[];
  pilot: boolean;
  batch?: string;
  goal?: string;
  press?: string;
  decision?: Decision;
};
export function reviewed(rows: AuditRow[], path: string) {
  const current = new Map(rows.map((r) => [r.key, r]));
  if (existsSync(path))
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const event: Decision = JSON.parse(line);
      const row = current.get(event.key);
      if (row?.hash === event.hash) row.decision = event;
    }
  const accepted = rows.filter((r) => r.decision?.state === 'accepted').length;
  const fix = rows.filter((r) => r.decision?.state === 'fix').length;
  return {
    accepted,
    fix,
    pending: rows.length - accepted - fix,
    simulated: rows.filter((r) => r.simulated).length,
  };
}
export function reviewPlugin(): Plugin {
  return {
    name: 'cardlab-local-review',
    apply: 'serve',
    configureServer(server) {
      if (server.config.mode !== 'development') return;
      const root = join(server.config.root, 'var/cardlab/audit');
      const path = join(root, 'current.json'),
        log = join(root, 'reviews.jsonl');
      let stamp = '',
        rows: AuditRow[] = [];
      function read() {
        const update = [path, log].map((f) => (existsSync(f) ? statSync(f).mtimeMs : 0)).join('/');
        if (update === stamp) return;
        const manifest = JSON.parse(readFileSync(path, 'utf8'));
        rows = [...manifest.rows, ...(manifest.supplements ?? [])].map(
          ({
            key,
            hash,
            group,
            name,
            type,
            origin,
            simulated,
            issues,
            pilot,
            batch,
            goal,
            press,
          }: AuditRow) => ({
            key,
            hash,
            group,
            name,
            type,
            origin,
            simulated,
            issues,
            pilot,
            batch,
            goal,
            press,
          }),
        );
        reviewed(rows, log);
        stamp = update;
      }
      server.middlewares.use('/__cardlab/reviews', async (req, res) => {
        const reply = (code: number, data: unknown) => {
          res.statusCode = code;
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(data));
        };
        const host = req.headers.host ?? '';
        if (
          !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') ||
          !/^(127\.0\.0\.1|localhost):\d+$/.test(host) ||
          (req.headers.origin && req.headers.origin !== 'http://' + host)
        )
          return reply(403, '仅限本机同源访问');
        try {
          if (req.method === 'GET') {
            read();
            return reply(200, rows);
          }
          if (
            req.method !== 'POST' ||
            req.headers.origin !== 'http://' + host ||
            req.headers['content-type'] !== 'application/json'
          )
            return reply(403, '请从复核台提交');
          let body = '';
          req.setEncoding('utf8');
          for await (const s of req) {
            body += s;
            if (body.length > 4096) return reply(413, '记录过长');
          }
          read();
          const { key, hash, state, reviewer, note, previous } = JSON.parse(body);
          const row = rows.find((x) => x.key === key);
          if (!row || row.hash !== hash || (row.decision?.at ?? null) !== previous)
            return reply(409, '清单或复核意见已变化，请重新载入');
          if (
            !['accepted', 'fix'].includes(state) ||
            typeof reviewer !== 'string' ||
            !reviewer.trim() ||
            reviewer.length > 64 ||
            typeof note !== 'string' ||
            note.length > 600 ||
            (!note.trim() && state === 'fix')
          )
            return reply(400, '请填写复核人及返工原因');
          const event = { key, hash, state, reviewer, note, at: new Date().toISOString() };
          appendFileSync(log, JSON.stringify(event) + '\n');
          row.decision = event;
          stamp = '';
          reply(200, event);
        } catch {
          reply(503, '清单不可用。请运行 npm run data:faces 并检查复核日志');
        }
      });
    },
  };
}
