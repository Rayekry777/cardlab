import {
  loadImage,
  registerCandidate,
  repairBounds,
  type Design,
  type EditRegion,
} from './project';
import { readTask, stageTask } from './store';
export const targets = { background: '背景', source: '人物或正面', back: '背面', texture: '压纹' };
export type Target = keyof typeof targets;
export async function digest(bytes: string | ArrayBuffer) {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes,
  );
  return Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('');
}
type Channel = 'local' | 'api';
export type TaskHeader = {
  format: 'CardLab.task/1';
  project: string;
  revision: number;
  layer: Target;
  base: string;
  width: number;
  height: number;
  jobId: string;
  policy: {
    scope: 'admin' | 'player';
    edition: string;
    editable: EditRegion | null;
    width: number;
    height: number;
    channel: Channel;
  };
};
export type Candidate = Awaited<ReturnType<typeof registerCandidate>> & {
  sent: TaskHeader;
  original: string;
  sha256: string;
  width: number;
  height: number;
};
export function inputOf(p: Design, layer: Target) {
  return p[layer] ?? (layer === 'back' ? p.referenceBack : undefined) ?? '';
}
const administrator = import.meta.env.DEV || import.meta.env.MODE === 'admin';
export async function task(
  p: Design,
  layer: Target,
  description: string,
  channel: Channel,
  consent: boolean,
  editable: EditRegion | null,
  confirmedMissing = '',
) {
  const text = description.trim();
  if (!text || text.length > 1200) throw Error('请填写制作要求');
  const allowExternal = channel === 'api';
  if (allowExternal && (!consent || p.edition))
    throw Error('缺少本次外发授权，正式版别须通过后台授权流程');
  if (p.edition && !administrator) throw Error('正式版别任务仅供管理工作台采纳');
  const face = layer === 'source' || layer === 'back';
  const input = inputOf(p, layer);
  if (face && p.edition && (!input || !editable)) throw Error('正式版别需有原图并指定局部修复范围');
  if (editable && (!face || !input)) throw Error('请选择已有图像的正面或背面');
  const prompt = p.edition
    ? '严格保留参考图的构图、色彩、人物、号码、边框与印刷文字。不可虚构签名、限量编号、标志或数据。缺乏依据的细节保留原样。\n' +
      text
    : text;
  const base = await digest(input);
  const reference = input ? await loadImage(input) : undefined;
  const policy: TaskHeader['policy'] = {
    scope: p.edition ? 'admin' : 'player',
    edition: p.edition ?? '',
    editable: editable ? [...editable] : null,
    width: reference?.naturalWidth ?? 0,
    height: reference?.naturalHeight ?? 0,
    channel,
  };
  if (editable) repairBounds(editable, policy.width, policy.height);
  const wide = reference && reference.naturalWidth > reference.naturalHeight;
  const width = wide ? 1400 : 1000,
    height = wide ? 1000 : 1400;
  const spec = [
    p.id,
    p.version,
    layer,
    base,
    prompt,
    width,
    height,
    allowExternal,
    policy.scope,
    policy.edition,
    policy.editable,
    policy.width,
    policy.height,
    policy.channel,
  ];
  const jobId = await digest(JSON.stringify(spec) + '\n' + input);
  const header: TaskHeader = {
    format: 'CardLab.task/1',
    project: p.id,
    revision: p.version,
    layer,
    base,
    width,
    height,
    jobId,
    policy,
  };
  await stageTask(header, undefined, false, confirmedMissing);
  return { ...header, prompt, input, allowExternal };
}
export function exportJob(data: Awaited<ReturnType<typeof task>>) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  a.download = 'CardLab-' + data.jobId.slice(0, 12) + '.cltask';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
// A hand-authored Agent envelope may not have passed through Pillow. A moving
// image cannot be verified against a single still-frame comparison.
export function stillRaster(buffer: ArrayBuffer, mime: string) {
  const bytes = new Uint8Array(buffer);
  const chunk = (offset: number, length = 4) =>
    String.fromCharCode(...bytes.subarray(offset, offset + length));
  if (mime === 'jpeg') return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (mime === 'webp') {
    return chunk(0) === 'RIFF' && chunk(8) === 'WEBP' && (chunk(12) !== 'VP8X' || !(bytes[20] & 2));
  }
  if (mime !== 'png' || chunk(0, 8) !== '\x89PNG\r\n\x1a\n') return false;
  const view = new DataView(buffer);
  for (let pos = 8; pos + 12 <= bytes.length; pos += 12 + view.getUint32(pos)) {
    const type = chunk(pos + 4);
    if (type === 'acTL') return false;
    if (type === 'IDAT') return true;
  }
  return false;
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
  const record = await readTask(jobId);
  if (!record) throw Error('本机无此任务或任务缺少授权范围，请在当前版本重新导出');
  if (record.state === 'applied') throw Error('任务已应用');
  const { sent } = record;
  if (
    sent.jobId !== jobId ||
    sent.project !== p.id ||
    sent.layer !== layer ||
    !Object.hasOwn(targets, sent.layer)
  )
    throw Error('返回图层不匹配');
  await requireCurrent(p, sent);
  if (
    typeof image !== 'string' ||
    image.length >= 34_000_000 ||
    !/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/.test(image)
  )
    throw Error('无效的图层数据');
  const bytes = await (await fetch(image)).arrayBuffer();
  const sha256 = await digest(bytes);
  if (sha256 !== data.sha256) throw Error('图层校验失败');
  if (bytes.byteLength > 24 * 1024 ** 2) throw Error('图层数据过大');
  if (!stillRaster(bytes, image.slice(11, image.indexOf(';'))))
    throw Error('请导入单帧 PNG、JPEG 或 WebP 图层');
  if (record.candidate && record.sha256 !== sha256) throw Error('同一任务已有不同的候选，请先核对');
  const bitmap = await loadImage(image);
  if (
    data.width !== bitmap.width ||
    data.height !== bitmap.height ||
    bitmap.width * bitmap.height > 52000000
  )
    throw Error('结果尺寸或比例不匹配');
  const repair = sent.policy.editable;
  const frame = repair ? sent.policy : sent;
  const candidate: Candidate = {
    sent,
    sha256,
    width: bitmap.width,
    height: bitmap.height,
    ...(await registerCandidate(
      image,
      bitmap,
      inputOf(p, sent.layer),
      frame.width,
      frame.height,
      repair,
    )),
    original: image,
  };
  await stageTask(sent, candidate);
  return candidate;
}
export async function requireCurrent(p: Design, sent: TaskHeader) {
  if (sent.policy.scope === 'admin' && !administrator)
    throw Error('正式版别任务仅供管理工作台采纳');
  if (
    p.id !== sent.project ||
    p.version !== sent.revision ||
    (p.edition ?? '') !== sent.policy.edition ||
    sent.base !== (await digest(inputOf(p, sent.layer)))
  )
    throw Error('工程、版别或图层已更改，不能覆盖当前稿，请重新导出任务');
}
export function mergeCandidate(p: Design, c: Candidate) {
  if (
    p.id !== c.sent.project ||
    p.version !== c.sent.revision ||
    p.aiLayers?.[c.sent.layer] === c.sent.jobId
  )
    throw Error('工程已变化或任务已应用');
  const layer = c.sent.layer;
  const patch: Partial<Design> = {
    [layer]: c.image,
    aiLayers: { ...p.aiLayers, [layer]: c.sent.jobId },
  };
  if (layer === 'source') patch.original = p.original ?? p.source ?? c.original;
  if (layer === 'background') patch.layered = true;
  return patch;
}
export async function bridge(
  path: 'jobs' | 'status',
  token: string,
  data: unknown,
  signal?: AbortSignal,
) {
  const res = await fetch('http://127.0.0.1:5282/' + path, {
    method: 'POST',
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token.trim() },
    body: JSON.stringify(data),
    signal,
  });
  const r = await res.json();
  if (!res.ok) throw Error(r.error ?? '请求失败');
  return r;
}
