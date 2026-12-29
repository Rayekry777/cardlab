import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { examine, pilotKeys } from './art-batches.mjs';
import leads from './art-references.json' with { type: 'json' };
const root = 'var/cardlab/audit/';
const load = (p, def) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : def);
const { summary: s, rows, supplements, groups, renderer } = load(root + 'current.json');
const decoded = load(root + 'decoded.json');
const verification = examine(rows);
writeFileSync(root + 'batches.json', JSON.stringify(verification, null, 2));
if (decoded.summary.renderer !== renderer) throw Error('Rerun npm run qa:decode');
const sources = Object.values(load('static/previews/nba-local/masters/index.json', {}));
const masters = new Map(sources.map((x) => [x.face, x]));
const all = [...rows, ...supplements];
const real = all.filter((r) => !r.simulated);
const links = new Map();
const origin = (r) => (r.origin ? r.origin + '/' + r.key.split('/')[1] : null);
for (const r of all) if (origin(r)) links.set(origin(r), (links.get(origin(r)) ?? 0) + 1);
const count = (list, p) => list.filter(p).length;
const reason = (r) => {
  if (r.invalid) return '文件损坏';
  if (r.decision?.state === 'fix') return '已标记返工';
  if (r.type === 'record') return '缺少可靠构图';
  if (r.type === 'simulation') return '缺同版背面';
  if (r.type === 'product-promotion') return '需同版实拍';
  if (r.type === 'parallel') return '需核对同版图案';
  if (r.type === 'template') return '缺独立原版';
  if (r.press === 'replace') return '更换印刷原件';
  if (r.press === 'review') return '复查印刷图';
  if (r.quality === 'upgrade-needed') return '优先替换原件';
  if (r.quality === 'screened-detail-pending') return '需原尺寸复查';
  return '检查实拍与母版';
};
const cell = (v) => {
  const str = String(v ?? '');
  return '"' + (/^[=+@-]/.test(str) ? "'" : '') + str.replaceAll('"', '""') + '"';
};
function csv(name, head, records) {
  const content = [head, ...records].map((row) => row.map(cell).join(',')).join('\r\n');
  writeFileSync(root + name, '\ufeff' + content + '\r\n');
}
const sorted = all
  .slice()
  .sort(
    (a, b) =>
      Number(b.pilot) - Number(a.pilot) ||
      Number(b.decision?.state === 'fix') - Number(a.decision?.state === 'fix') ||
      Number(a.simulated) - Number(b.simulated) ||
      (links.get(b.key) ?? 0) - (links.get(a.key) ?? 0) ||
      a.key.localeCompare(b.key),
  );
csv(
  'faces.csv',
  [
    '版别与面',
    '球员',
    '系列',
    '类型',
    '参考图',
    '来源裁后短边',
    '共用面数',
    '原件印刷检查',
    '机器风险',
    '处理建议',
    '复核',
    '复核人',
    '复核时间',
    '意见',
    '指纹',
  ],
  sorted.map((r) => [
    r.key,
    r.name,
    r.group,
    r.type,
    origin(r),
    masters.get(origin(r))?.sourcePixels,
    links.get(origin(r)),
    r.press,
    r.issues.join(' / '),
    reason(r),
    r.decision?.state ?? '待复核',
    r.decision?.reviewer,
    r.decision?.at,
    r.decision?.note,
    r.hash,
  ]),
);
csv(
  'references.csv',
  [
    '需补版别与面',
    '球员',
    '系列',
    '优先原因',
    '参考版本',
    '检索词',
    '批次',
    '版别核对线索（待核实，未授权）',
  ],
  sorted
    .filter(
      (r) => r.type !== 'physical-card' || r.press === 'replace' || r.quality === 'upgrade-needed',
    )
    .map((r) => [
      r.key,
      r.name,
      r.group,
      reason(r),
      r.origin,
      ['2025-26 Topps Chrome Basketball', r.name, r.key.replace(/[-:/]/g, ' ')].join(' '),
      r.batch,
      leads[r.key.split('/')[0]]?.map((item) => item.url).join(' '),
    ]),
);
const lines = [
  '# CardLab 1.1 本机卡面审查',
  '',
  '清单包含 ' +
    s.groups +
    ' 个系列、' +
    s.editions +
    ' 个版别、' +
    s.faces +
    ' 个面。另列 ' +
    supplements.length +
    ' 张图库宣传图。未列明球员的事件 ' +
    s.unlisted.join('、') +
    ' 单独保留，不估算数量。',
  '',
  '共解码 ' +
    decoded.summary.files +
    ' 份独立图像，异常 ' +
    decoded.summary.invalid +
    ' 份。临时模拟 ' +
    s.decisions.simulated +
    ' 面。清单内待逐面复核 ' +
    s.decisions.pending +
    ' 面，已通过 ' +
    s.decisions.accepted +
    ' 面，待返工 ' +
    s.decisions.fix +
    ' 面。',
  '',
  '## 原件质量',
  '',
  '本轮印刷检查覆盖输入图与标准印刷输出。通过 ' +
    count(real, (r) => r.press === 'pass') +
    ' 面，需换源 ' +
    count(real, (r) => r.press === 'replace') +
    ' 面，待检查 ' +
    count(real, (r) => r.press === 'review') +
    ' 面，缺检查结果 ' +
    count(real, (r) => !r.press) +
    ' 面。下方历史来源标记按原始摄影质量统计，两项不可相加。',
  '',
  '有图的 ' +
    real.length +
    ' 个面中，来源清单标记 ' +
    count(real, (r) => r.quality === 'upgrade-needed') +
    ' 面需升级、' +
    count(real, (r) => r.quality === 'screened-detail-pending') +
    ' 面需看细节、' +
    count(real, (r) => r.quality === 'inspect-ready') +
    ' 面可供检视。来源状态与本轮展示复核分别统计，复核人见单面记录。',
  '',
  '裁切后短边小于 750 像素的母版有 ' +
    count(sources, (r) => r.sourcePixels < 750) +
    ' 张，超过 1,000 像素的有 ' +
    count(sources, (r) => r.sourcePixels > 1000) +
    ' 张。已有素材中 ' +
    count(sources, (r) => r.glare) +
    ' 张带干扰性反光标记。',
  '',
  '优先更换复用次数多的低质量源图。' +
    count(rows, (r) => r.quality === 'upgrade-needed') +
    ' 个清单面直接或间接受到需升级素材影响。每个版本仍需独立核实边框、签字、号码与印刷效果。',
  '',
  '## 五批复核与工艺检查',
  '',
  '|批次|版别|总面数|临时模拟|需换源影响|已验收|待复核|返工|',
  '|---|---:|---:|---:|---:|---:|---:|---:|',
  ...verification.waves.map(
    (w) =>
      '|' +
      [w.batch, w.editions, w.faces, w.simulated, w.replace, w.accepted, w.pending, w.flagged].join(
        '|',
      ) +
      '|',
  ),
  '',
  '工艺配置对照 ' +
    verification.pairs.length +
    ' 对，重复 ' +
    verification.pairs.filter((p) => !p.distinct).length +
    ' 对。此项不替代视觉检查。',
  '',
  '## 样卡 · ' + pilotKeys.length + ' 面，未签核 ' + verification.pilot.outstanding.length + ' 面',
  '',
  '|版别与面|类型|源图短边|检查项|',
  '|---|---|---:|---|',
  ...rows
    .filter((r) => r.pilot)
    .map(
      (r) =>
        '|' +
        [
          r.key,
          r.type,
          masters.get(origin(r))?.sourcePixels ?? '—',
          r.issues.join('、') || reason(r),
        ].join('|') +
        '|',
    ),
  '',
  '## 分系列覆盖',
  '',
  '|系列|版别|实拍正面|宣传正面|平行模拟|系列模板|文字占位|实拍背面|临时背面|',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
];
for (const [group, n] of Object.entries(groups)) {
  const f = decoded.groups[group + '/front'],
    b = decoded.groups[group + '/back'];
  lines.push(
    '|' +
      [
        group,
        n,
        ...['physical-card', 'product-promotion', 'parallel', 'template', 'record'].map(
          (k) => f[k] ?? 0,
        ),
        b['physical-card'] ?? 0,
        b.simulation ?? 0,
      ].join('|') +
      '|',
  );
}
lines.push(
  '',
  '## 优先检查的共享原件',
  '',
  '|版别与面|球员|关联面数|机器标记|',
  '|---|---|---:|---|',
  ...real
    .filter((r) => r.quality === 'upgrade-needed')
    .sort((a, b) => links.get(b.key) - links.get(a.key))
    .slice(0, 20)
    .map(
      (r) =>
        '|' +
        [r.key, r.name, links.get(r.key), r.issues.join('、') || '需核对原件'].join('|') +
        '|',
    ),
  '',
  '[逐面明细](faces.csv) · [补图检索清单](references.csv)',
  '',
);
writeFileSync(root + 'report.md', lines.join('\n'));
console.log(root + 'report.md', all.length, 'sides');
if (verification.errors.length) {
  console.error('Gallery integrity issues', verification.errors.slice(0, 10));
  process.exitCode = 1;
}
