import { loadImage, preparePhoto, type Design } from './project';
export const targets = { background: '背景', source: '人物或正面', back: '背面', texture: '压纹' };
export type Target = keyof typeof targets;
export async function digest(bytes: string | ArrayBuffer) {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes,
  );
  return Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('');
}
const storageKey = (id: string) => 'cardlab:task:' + id;
export async function task(p: Design, layer: Target, description: string, allowExternal: boolean) {
  const text = description.trim();
  if (!text || text.length > 1200) throw Error('请填写制作要求');
  const prompt = p.edition
    ? '严格保留参考图的构图、色彩、人物、号码、边框与印刷文字。不可虚构签名、限量编号、标志或数据。缺乏依据的细节保留原样。\n' +
      text
    : text;
  const input = p[layer] ?? (layer === 'back' ? p.referenceBack : undefined) ?? '';
  const base = await digest(input);
  const reference = input ? await loadImage(input) : undefined;
  const wide = reference && reference.naturalWidth > reference.naturalHeight;
  const width = wide ? 1400 : 1000,
    height = wide ? 1000 : 1400;
  const spec = [p.id, p.version, layer, base, prompt, width, height, allowExternal];
  const jobId = await digest(JSON.stringify(spec) + '\n' + input);
  const header = {
    format: 'CardLab.task/1',
    project: p.id,
    revision: p.version,
    layer,
    base,
    width,
    height,
    jobId,
  };
  const existing = localStorage.getItem(storageKey(jobId));
  if (existing === 'applied') throw Error('此任务已合并');
  localStorage.setItem(storageKey(jobId), JSON.stringify(header));
  localStorage.setItem('cardlab:last-task:' + p.id, jobId);
  return { ...header, prompt, input, allowExternal };
}
export const lastJob = (id: string) => localStorage.getItem('cardlab:last-task:' + id);
export function exportJob(data: Awaited<ReturnType<typeof task>>) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  a.download = 'CardLab-' + data.jobId.slice(0, 12) + '.cltask';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export async function decodeResult(p: Design, data: Record<string, unknown>) {
  const { jobId, image, layer } = data;
  if (
    data.format !== 'CardLab.result/1' ||
    typeof jobId !== 'string' ||
    !/^[a-f0-9]{64}$/.test(jobId) ||
    data.project !== p.id
  )
    throw Error('结果与当前工程不匹配');
  const raw = localStorage.getItem(storageKey(jobId));
  if (!raw || raw === 'applied') throw Error('任务已应用或本机无此任务');
  const sent = JSON.parse(raw) as Awaited<ReturnType<typeof task>>;
  if (sent.project !== p.id || sent.layer !== layer || !Object.hasOwn(targets, sent.layer))
    throw Error('返回图层不匹配');
  if (
    typeof image !== 'string' ||
    image.length > 34_000_000 ||
    !/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/.test(image)
  )
    throw Error('无效的图层数据');
  const bytes = await (await fetch(image)).arrayBuffer();
  if ((await digest(bytes)) !== data.sha256) throw Error('图层校验失败');
  const bitmap = await loadImage(image);
  if (
    data.width !== bitmap.width ||
    data.height !== bitmap.height ||
    bitmap.width * bitmap.height > 52000000 ||
    Math.abs(bitmap.width / bitmap.height / (sent.width / sent.height) - 1) > 0.09
  )
    throw Error('结果尺寸或比例不匹配');
  return {
    sent,
    image: await preparePhoto(image, sent.layer !== 'back' && sent.width < sent.height),
    original: image,
  };
}
export type Candidate = Awaited<ReturnType<typeof decodeResult>>;
export async function conflict(p: Design, c: Candidate) {
  return (
    c.sent.base !==
    (await digest(p[c.sent.layer] ?? (c.sent.layer === 'back' ? p.referenceBack : undefined) ?? ''))
  );
}
export function mergeCandidate(p: Design, c: Candidate) {
  if (p.id !== c.sent.project || localStorage.getItem(storageKey(c.sent.jobId)) === 'applied')
    throw Error('工程已切换或结果已应用');
  const layer = c.sent.layer;
  const patch: Partial<Design> = {
    [layer]: c.image,
    aiLayers: { ...p.aiLayers, [layer]: c.sent.jobId },
  };
  if (layer === 'source') patch.original = p.original ?? p.source ?? c.original;
  if (layer === 'background') patch.layered = true;
  return patch;
}
export function complete(c: Candidate) {
  localStorage.setItem(storageKey(c.sent.jobId), 'applied');
}
export async function bridge(
  path: 'jobs' | 'status',
  token: string,
  data: unknown,
  signal?: AbortSignal,
) {
  const res = await fetch('http://127.0.0.1:5282/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token.trim() },
    body: JSON.stringify(data),
    signal,
  });
  const r = await res.json();
  if (!res.ok) throw Error(r.error ?? '请求失败');
  return r;
}
