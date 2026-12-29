import { officialBackup, importArchive, openDatabase } from '../storage';
import { issue, nextPack, type Batch, type EventRecord, type Draft } from '../issuance/engine';
import { templates } from '../cards/templates';
import { loadImage, type Design } from './project';
import type { Candidate, TaskHeader } from './tasks';

export interface Workspace {
  draft?: Draft;
  projects: Design[];
  published: Design[];
  batches: Batch[];
  events: EventRecord[];
}
export const empty = (): Workspace => ({ projects: [], published: [], batches: [], events: [] });
export type Snapshot = { data: Workspace; version: number; writeId?: string };
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));
export function readLocal<T>(key: string): Promise<T | undefined> {
  return openDatabase().then(
    (db) =>
      new Promise((resolve, reject) => {
        const req = db.transaction('studio').objectStore('studio').get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}
export function writeAdmin(value: Design[], previous: Design[]) {
  return openDatabase().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction('studio', 'readwrite');
        const store = tx.objectStore('studio');
        const check = store.get('official-designs');
        check.onsuccess = () => {
          if (JSON.stringify(check.result ?? []) !== JSON.stringify(previous)) {
            tx.abort();
            return;
          }
          store.put(copy(value), 'official-designs');
        };
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? Error(conflict));
      }),
  );
}
export const conflict = '另一标签页已修改创作室，请先导出工程或刷新后再试';
function commit(tx: IDBTransaction, state: Snapshot) {
  const s = tx.objectStore('studio');
  const rev = s.get('revision');
  rev.onsuccess = () => {
    if ((rev.result ?? 0) !== state.version) {
      tx.abort();
      return;
    }
    s.put({ ...state, version: state.version + 1 }, 'workspace');
    s.put(state.version + 1, 'revision');
  };
}
type TaskRecord = {
  sent: TaskHeader;
  state: 'sent' | 'pending' | 'applied' | 'declined';
  candidate?: Candidate;
  sha256?: string;
};
const taskKey = (job: string) => 'assist:' + job;
const lastKey = (project: string) => 'assist-last:' + project;
const apiKey = (project: string) => 'assist-api:' + project;
export function readTask(id: string) {
  return readLocal<TaskRecord>(taskKey(id));
}
export function lastJob(project: string) {
  return readLocal<string>(lastKey(project));
}
export function lastApiJob(project: string) {
  return readLocal<string>(apiKey(project));
}
// A job contains neither its prompt nor its source image once it has left the editor.
// Keep the original reply and its corrected preview until review succeeds.
export async function stageTask(
  sent: TaskHeader,
  candidate?: Candidate,
  decline = false,
  confirmedMissing = '',
) {
  const db = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('studio', 'readwrite');
    const s = tx.objectStore('studio');
    let problem = '';
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? Error(problem || conflict));
    const key = taskKey(sent.jobId);
    const req = s.get(key);
    req.onsuccess = () => {
      const prior: TaskRecord | undefined = req.result;
      if (prior?.state === 'applied') problem = '任务已应用';
      else if (prior && JSON.stringify(prior.sent) !== JSON.stringify(sent))
        problem = '任务信息不一致，请重新导出';
      else if (!prior && candidate) problem = '本机无此任务';
      else if (prior?.state === 'pending' && (!candidate || prior.sha256 !== candidate.sha256))
        problem = '此任务已有待核对候选，请先处理';
      else if (
        !candidate &&
        prior &&
        sent.policy.channel === 'api' &&
        !(prior.state === 'sent' && confirmedMissing === sent.jobId)
      )
        problem = '任务已提交，请查询已有结果，避免重复扣费';
      if (problem) return tx.abort();
      const next: TaskRecord = {
        sent,
        state: decline ? 'declined' : candidate ? 'pending' : 'sent',
        candidate: decline ? undefined : candidate,
        sha256: candidate?.sha256,
      };
      s.put(next, key);
      s.put(sent.jobId, lastKey(sent.project));
      if (sent.policy.channel === 'api') s.put(sent.jobId, apiKey(sent.project));
    };
  });
}
export async function save(state: Snapshot, accepted?: Candidate) {
  const db = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('studio', 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? Error(conflict));
    if (accepted) {
      const { sent } = accepted;
      const s = tx.objectStore('studio');
      const job = s.get(taskKey(sent.jobId));
      const workspace = s.get('workspace');
      workspace.onsuccess = () => {
        const prior: TaskRecord | undefined = job.result;
        const before = (workspace.result as Snapshot | undefined)?.data.projects.find(
          (p) => p.id === sent.project,
        );
        const after = state.data.projects.find((p) => p.id === sent.project);
        if (
          prior?.state !== 'pending' ||
          prior.sha256 !== accepted.sha256 ||
          JSON.stringify(prior.sent) !== JSON.stringify(sent) ||
          before?.version !== sent.revision ||
          (before.edition ?? '') !== sent.policy.edition ||
          after?.version !== sent.revision + 1 ||
          after.aiLayers?.[sent.layer] !== sent.jobId ||
          after[sent.layer] !== prior.candidate?.image
        )
          return tx.abort();
        s.put({ sent, state: 'applied', sha256: accepted.sha256 }, taskKey(sent.jobId));
      };
    }
    commit(tx, state);
  });
}
export type Scope = 'card' | 'pack' | 'backup';
type Contents = {
  scope: Scope;
  data: Workspace;
  official?: Awaited<ReturnType<typeof officialBackup>>;
};
async function digest(value: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(buf)].map((n) => n.toString(16).padStart(2, '0')).join('');
}
// The portable edition keeps the visible cutout but never its hidden background or editor history.
async function printable(p: Design): Promise<Design> {
  const {
    hand,
    mask,
    subtract: _subtract,
    referenceBack: _reference,
    original: _original,
    aiLayers: _ai,
    ...out
  } = p;
  if (!p.layered) delete out.background;
  const ink = hand ?? mask;
  if (!ink || !p.source || !p.layered) return { ...out, mask: ink };
  const [photo, matte] = await Promise.all([loadImage(p.source), loadImage(ink)]);
  const canvas = document.createElement('canvas');
  canvas.width = photo.width;
  canvas.height = photo.height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(photo, 0, 0);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(matte, 0, 0, photo.width, photo.height);
  return { ...out, source: canvas.toDataURL('image/webp', 0.96) };
}
export async function exportFile(scope: Scope, data: Workspace, item?: Design | Batch) {
  let payload: Contents = { scope, data: empty() };
  if (scope === 'card') payload.data.projects = [item as Design];
  else if (scope === 'pack') {
    const batch = item as Batch;
    payload.data.batches = [{ ...batch, opened: 0, misses: 0 }];
    for (const p of data.published)
      if (batch.pool.some((c) => c.id === p.id)) payload.data.published.push(await printable(p));
  } else payload = { scope, data, official: await officialBackup() };
  const content = JSON.stringify(payload);
  if (content.length > 220_000_000) throw Error('本地备份超过可导入大小，请拆分导出');
  const file = new Blob(
    [JSON.stringify({ format: 'CardLab', version: 3, hash: await digest(content), payload })],
    { type: 'application/json' },
  );
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = 'CardLab-' + new Date().toISOString().replace(/[:.]/g, '-') + '.cl' + scope;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
const validId = (x: string) => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,90}$/.test(x);
const color = (x: string) => /^#[a-f0-9]{6}$/i.test(x);
const media = (x?: string) =>
  x === undefined ||
  (typeof x === 'string' &&
    x.length < 34_000_000 &&
    /^data:image\/(png|webp|jpeg);base64,[a-zA-Z0-9+/]+=*$/.test(x));
const within = (x: number, min: number, max: number) => Number.isFinite(x) && x >= min && x <= max;
export function checkDesign(p: Design) {
  if (
    !validId(p.id) ||
    (p.aiLayers !== undefined &&
      (!p.aiLayers ||
        typeof p.aiLayers !== 'object' ||
        Array.isArray(p.aiLayers) ||
        Object.entries(p.aiLayers).some(
          ([k, v]) =>
            !['source', 'background', 'texture', 'back'].includes(k) ||
            typeof v !== 'string' ||
            !/^[a-f0-9]{64}$/.test(v),
        ))) ||
    (p.edition !== undefined && !/^[a-zA-Z0-9_:-]{1,128}$/.test(p.edition)) ||
    ![p.name, p.number, p.caption, p.group].every(
      (s) => typeof s === 'string' && s.length <= 100,
    ) ||
    ![p.layered, p.label, p.locked].every((x) => typeof x === 'boolean') ||
    !within(p.weight, Number.MIN_VALUE, 1e6) ||
    !Number.isInteger(p.supply) ||
    !within(p.supply, 0, 99999) ||
    !color(p.color) ||
    !color(p.finish.tint) ||
    !Number.isInteger(p.series) ||
    !templates[p.series] ||
    ![
      p.source,
      p.original,
      p.referenceBack,
      p.background,
      p.back,
      p.mask,
      p.hand,
      p.foil,
      p.texture,
    ].every(media) ||
    ![p.finish.depth, p.finish.roughness, p.finish.gloss, p.finish.relief].every((v) =>
      within(v, 0, 1),
    ) ||
    !within(p.finish.kind, 0, 6) ||
    !Number.isInteger(p.finish.kind) ||
    !within(p.tier, 0, 4) ||
    !Number.isInteger(p.tier) ||
    !within(p.zoom, 0.5, 1.35) ||
    !within(p.x, -20, 20) ||
    !within(p.y, -20, 20) ||
    !within(p.labelY, -300, 28) ||
    !within(p.version, 1, Number.MAX_SAFE_INTEGER) ||
    !within(p.updated, 0, Number.MAX_SAFE_INTEGER)
  )
    throw Error('工程字段或资源不合法');
}
function verifyDraft(draft: Draft) {
  if (
    !Array.isArray(draft.included) ||
    !draft.included.every(validId) ||
    !media(draft.rules.cover) ||
    !color(draft.rules.color) ||
    !Array.isArray(draft.rules.slots) ||
    draft.rules.slots.some((x) => !x || typeof x.group !== 'string')
  )
    throw Error('规则草稿不兼容');
}

// Keep only the editable pack rules in this tab while IndexedDB is still writing.
const pendingKey = 'cardlab:studio:pending-rules';
export function forgetPendingRules() {
  try {
    sessionStorage.removeItem(pendingKey);
  } catch {
    // Private browsing may disable session storage. IndexedDB remains authoritative.
  }
}

export function rememberRules(draft: Draft, version: number, writing?: string, starter?: string) {
  try {
    sessionStorage.setItem(pendingKey, JSON.stringify({ draft, version, writing, starter }));
    return true;
  } catch {
    forgetPendingRules();
    return false;
  }
}

export function recoverRules(
  snapshot: Snapshot | undefined,
  projects: Design[],
): Draft | undefined {
  try {
    const raw = sessionStorage.getItem(pendingKey);
    if (!raw) return;
    const { draft, version, writing, starter } = JSON.parse(raw);
    // A previous edit in this same tab can finish between the last keystroke and reload.
    const ownWrite =
      writing && snapshot && snapshot.writeId === writing && snapshot.version === version + 1;
    if (version !== (snapshot?.version ?? 0) && !ownWrite) {
      forgetPendingRules();
      return;
    }
    verifyDraft(draft);
    if (!snapshot && starter && projects.length === 1) {
      draft.included = draft.included.map((id: string) => (id === starter ? projects[0].id : id));
    }
    return draft;
  } catch {
    forgetPendingRules();
  }
}

function verifyWorkspace(w: Workspace) {
  for (const list of [w.projects, w.published, w.batches, w.events])
    if (!Array.isArray(list) || new Set(list.map((x) => x.id)).size !== list.length)
      throw Error('文件包含重复编号');
  if (w.draft) verifyDraft(w.draft);
  for (const p of [...w.projects, ...w.published]) checkDesign(p);
  const ids = new Set(w.published.map((p) => p.id));
  const events = new Map(w.events.map((e) => [e.id, e]));
  if (w.events.length > 100000 || w.batches.length > 1000) throw Error('文件条目过多');
  let count = 0;
  for (const b of w.batches) {
    if (
      !validId(b.id) ||
      !color(b.rules.color) ||
      !media(b.rules.cover) ||
      !b.pool.every((x) => ids.has(x.id)) ||
      !Number.isInteger(b.opened) ||
      b.opened < 0 ||
      b.opened > w.events.length
    )
      throw Error('发行批次缺少必要资源');
    let expected = issue(b.rules, b.pool, b.id);
    if (JSON.stringify(expected.schedule) !== JSON.stringify(b.schedule))
      throw Error('有限库存与规则不匹配');
    for (let i = 0; i < b.opened; i++) {
      const { record, batch } = nextPack(expected);
      expected = batch;
      const e = events.get(record.id);
      if (
        !e ||
        e.batch !== b.id ||
        e.index !== i ||
        JSON.stringify(e.pulls) !== JSON.stringify(record.pulls) ||
        e.faces.length !== e.pulls.length ||
        e.faces.some((x) => !['front', 'back', 'unseen'].includes(x))
      )
        throw Error('私人开包回放校验失败');
      count++;
    }
    if (expected.misses !== b.misses) throw Error('保底进度不匹配');
  }
  if (count !== w.events.length) throw Error('存在无批次的开包记录');
}
export async function previewImport(file: File, current: Workspace) {
  if (file.size > 250_000_000) throw Error('文件过大');
  const text = await file.text(),
    envelope = JSON.parse(text);
  if (envelope.schemaVersion === 1 && Array.isArray(envelope.openings)) {
    return {
      label: '收藏存档 · ' + envelope.openings.length + ' 包，自动跳过重复记录',
      apply: async () => {
        await importArchive(text);
      },
    };
  }
  const a: Contents = envelope.payload;
  if (
    ![2, 3].includes(envelope.version) ||
    envelope.format !== 'CardLab' ||
    !['card', 'pack', 'backup'].includes(a.scope) ||
    envelope.hash !== (await digest(JSON.stringify(a)))
  )
    throw Error('文件损坏或版本不兼容');
  if (
    a.scope !== 'backup' &&
    (a.official ||
      a.data.events.length ||
      a.data.draft ||
      (a.scope === 'pack'
        ? a.data.projects.length || a.data.batches.length !== 1
        : a.data.projects.length !== 1 || a.data.published.length || a.data.batches.length))
  )
    throw Error('文件包含范围外的数据');
  verifyWorkspace(a.data);
  if (typeof Image !== 'undefined') {
    const sources = new Set(
      [...a.data.projects, ...a.data.published].flatMap((p) => [
        p.source,
        p.original,
        p.referenceBack,
        p.background,
        p.back,
        p.mask,
        p.hand,
        p.foil,
        p.texture,
      ]),
    );
    for (const b of a.data.batches) sources.add(b.rules.cover);
    sources.add(a.data.draft?.rules.cover);
    for (const src of sources) {
      if (!src) continue;
      const img = await loadImage(src).catch(() => {
        throw Error('文件中存在损坏的图片');
      });
      if (img.width * img.height > 52000000) throw Error('工程图片尺寸超限');
    }
  }
  const result = copy(current);
  if (!result.draft && a.scope === 'backup' && a.data.draft) result.draft = a.data.draft;
  let added = 0,
    skipped = 0,
    upgraded = 0;
  for (const key of ['projects', 'published'] as const) {
    for (const p of a.data[key]) {
      const found = result[key].findIndex((old) => old.id === p.id);
      if (found < 0) {
        result[key].push(p);
        added++;
      } else if (JSON.stringify(result[key][found]) === JSON.stringify(p)) {
        skipped++;
      } else if (key === 'projects') {
        const id = 'copy-' + (await digest(JSON.stringify(p))).slice(0, 32);
        if (result.projects.some((x) => x.id === id)) {
          skipped++;
          continue;
        }
        result.projects.push({ ...p, id, name: p.name.slice(0, 96) + ' 副本' });
        added++;
      } else if (result[key][found].updated < p.updated) {
        result[key][found] = p;
        upgraded++;
      } else skipped++;
    }
  }
  for (const b of a.data.batches) {
    const local = result.batches.find((x) => x.id === b.id);
    if (!local) {
      result.batches.push(b);
      added++;
      continue;
    }
    if (
      JSON.stringify(local.rules) !== JSON.stringify(b.rules) ||
      JSON.stringify(local.pool) !== JSON.stringify(b.pool)
    )
      throw Error('同批次规则冲突');
    if (b.opened > local.opened) {
      Object.assign(local, b);
      upgraded++;
    } else skipped++;
  }
  const existing = new Map(result.events.map((e) => [e.id, e]));
  for (const e of a.data.events) {
    const prev = existing.get(e.id);
    if (!prev) {
      result.events.push(e);
      added++;
    } else if (e.date !== prev.date || JSON.stringify(e.pulls) !== JSON.stringify(prev.pulls))
      throw Error('发现离线分叉，不能合并同一批次的两次消耗');
    else {
      prev.faces = prev.faces.map((face, i) => (face === 'unseen' ? e.faces[i] : face));
      skipped++;
    }
  }
  verifyWorkspace(result);
  return {
    label:
      '新增 ' +
      added +
      ' 项 · 更新 ' +
      upgraded +
      ' 项 · 跳过 ' +
      skipped +
      ' 项' +
      (a.official ? '，含正式收藏' : ''),
    apply: async (version: number) => {
      const state = { version, data: result };
      if (a.official)
        await importArchive(a.official.log, {
          desks: a.official.desks,
          write: (tx) => commit(tx, state),
        });
      else await save(state);
    },
  };
}
