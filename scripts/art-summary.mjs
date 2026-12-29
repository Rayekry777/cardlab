// Local handoff report. Do not publish this folder or copy its images to docs.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { examine, evidenceKey } from './art-batches.mjs';
const read = (file) => JSON.parse(readFileSync('var/' + file + '.json', 'utf8'));
const data = read('cardlab/audit/current');
const { summary: s, rows } = data;
const digest = evidenceKey(data);
const { waves, pilot } = examine(rows);
const renders = read('qa/all-faces/results');
const pairs = read('qa/pair-proof/results');
const lights = read('qa/optical-regression/report');
const assets = read('qa/render-bundles/all');
const matrix = read('qa/quality/report');
const batchFiles = waves.map((w) => read('cardlab/audit/batch-' + w.batch));
const decoded = read('cardlab/audit/decoded').summary;
if (
  [renders, pairs, lights, ...batchFiles].some((x) => x.evidence !== digest) ||
  batchFiles.some((x) => x.stagedHash !== assets.stagedHash) ||
  decoded.renderer !== data.renderer
)
  throw Error('Review evidence is stale. Refresh the local checks before reporting.');
const wide = (side) =>
  renders.checks.filter((item) => item.key.endsWith('/' + side) && item.width > item.height).length;
const staged = read('cardlab/renders/all/render-index').faces;
const live = JSON.parse(readFileSync('static/previews/nba-local/render-index.json', 'utf8')).faces;
const active = new Set(
  Object.entries(staged)
    .filter(([sha, entry]) => JSON.stringify(live[sha]) === JSON.stringify(entry))
    .map(([, entry]) => entry.face),
);
const cohort = rows.filter((r) => r.pilot);
const series = waves.map((w, i) => {
  const b = batchFiles[i];
  const enabled = b.sources.filter((key) => active.has(key)).length;
  return (
    '|[' +
    w.batch +
    '](../cardlab/audit/batch-' +
    w.batch +
    '.json)|' +
    w.groups.length +
    '|' +
    w.editions +
    '|' +
    renders.batches[w.batch] +
    '|' +
    w.simulated +
    '|' +
    b.sources.length +
    '|' +
    b.affected.length +
    '|' +
    (!b.sources.length ? '无合格原件' : enabled + ' / ' + b.sources.length + ' 已启用') +
    '|'
  );
});
const perf = [];
for (const [name, key] of [
  ['桌面', 'desktop'],
  ['触屏模拟', 'mobile'],
  ['开发服触屏模拟减弱动态', 'mobile-reduced'],
  ['本机构建触屏模拟减弱动态', 'prod-mobile-reduced'],
  ['构建期间的触屏模拟减弱动态', 'build-mobile-reduced'],
  ['并行负载下的桌面', 'concurrent-desktop'],
  ['并行负载下的触屏模拟减弱动态', 'concurrent-mobile-reduced'],
]) {
  const file = /^(concurrent|build|prod)-/.test(key) ? key : 'soak-' + key;
  if (!existsSync('var/qa/showcase/' + file + '.json')) continue;
  const run = read('qa/showcase/' + file);
  const a = run.rounds.filter((r) => r.packs && r.inspect && r.shelf && r.rest);
  const missed =
    a.length !== 3 ||
    run.errors.length ||
    a.some(
      (r) =>
        r.packs.p95 > run.budget ||
        r.inspect.p95 > run.budget ||
        r.shelf.maxLive !== 1 ||
        r.shelf.twoFramesP95 > 100,
    );
  perf.push(
    '|[' +
      name +
      '](showcase/' +
      file +
      '.json)|' +
      a.map((r) => r.packs.p95).join(' / ') +
      '|' +
      a.map((r) => r.inspect.p95).join(' / ') +
      '|' +
      a.map((r) => r.shelf.twoFramesP95.toFixed(1)).join(' / ') +
      '|' +
      a.map((r) => r.packs.over100 + r.inspect.over100).join(' / ') +
      '|' +
      (missed ? '需复测' : '达标') +
      '|',
  );
}
const count = (n) => n.toLocaleString('en-US');
const status = assets.printStatus;
const report = [
  '# CardLab 卡面验收记录',
  '',
  '本机渲染证据 `' +
    digest.slice(0, 12) +
    '`。样卡通过展示复核 ' +
    (pilot.total - pilot.outstanding.length) +
    ' / ' +
    pilot.total +
    ' 面，其中 Codex AI 复核 ' +
    rows.filter(
      (r) =>
        r.pilot && r.decision?.state === 'accepted' && r.decision.reviewer?.startsWith('Codex'),
    ).length +
    ' 面。展示复核与实物校色、人工签核分别统计。全清单待核实的临时面 ' +
    count(s.decisions.simulated) +
    '。本报告不授予原件展示权。',
  '',
  '[打开 48 面前后对照与四组盲测](pilot/index.html) · [逐面清单](../cardlab/audit/faces.csv) · [换源检索](../cardlab/audit/references.csv) · [分系列报告](../cardlab/audit/report.md)',
  '',
  '样卡中有 ' +
    cohort.filter((r) => r.type === 'physical-card' && r.press === 'pass').length +
    ' 面通过原件印刷检查，' +
    cohort.filter((r) => r.simulated).length +
    ' 面为临时模拟，' +
    cohort.filter((r) => !r.simulated && r.press !== 'pass').length +
    ' 面仅用作参考。临时面核对版别、提示和可读性，不能作为实物还原依据。',
  '',
  '## 浏览器与原件检查',
  '',
  '- 现役图库共 ' +
    count(s.faces) +
    ' 面。[浏览器](all-faces/results.json)实际渲染 ' +
    count(renders.faces) +
    ' 面，错误 ' +
    renders.errors.length +
    '，横版正面 ' +
    count(wide('front')) +
    '、横版背面 ' +
    wide('back') +
    '。独立文件解码 ' +
    count(decoded.files) +
    ' 份，异常 ' +
    decoded.invalid +
    '。缩略图检测检验方向、尺寸及画面内容，不判断背文、签名和墨迹真实性。',
  '- [暂存复核](render-bundles/all.html)验证 ' +
    count(assets.counts.verifiedFaces) +
    ' 张母版、' +
    count(assets.counts.printFiles) +
    ' 张预览、' +
    count(assets.counts.maskFiles) +
    ' 张遮罩，技术错误 ' +
    assets.errors.length +
    '。印刷通过 ' +
    status.pass +
    ' 面、待查 ' +
    status.review +
    ' 面、待换源 ' +
    status.replace +
    ' 面。其中 ' +
    assets.details.filter((x) => x.nativeShort < 750).length +
    ' 面裁切后原图短边低于 750 像素。低清原因与待换源会重叠。',
  '- [关光对比](pair-proof/results.json)共 ' +
    pairs.comparisons.length +
    ' 对，报警 ' +
    pairs.issues.length +
    '。按 RGB 任一通道差超过 8/255 计算，最小变化区域 ' +
    (Math.min(...pairs.comparisons.map((x) => x.changed)) * 100).toFixed(2) +
    '%。像素差证明画面有区别。真实工艺仍需同版实物核对。',
  '- [光学回归](optical-regression/report.json)覆盖 ' +
    lights.ids.length +
    ' 张样卡，' +
    (lights.passed ? '通过' : '待查') +
    '。正视切换与回正的采样区域最大通道差 ' +
    Math.max(...lights.activation.map((x) => x.max), ...lights.angles.map((x) => x.rest.max)) +
    '/255。实物色差和原始印刷细节未被机器签核。',
  '- [设备模拟](quality/report.json)覆盖 ' +
    matrix.cases.length +
    ' 个场景，' +
    matrix.errors.length +
    ' 个错误。桌面和高像素比触屏检查画质切换、WebGL 丢失与恢复、热缓存离线切角。另测全程无 WebGL 的静态展示。',
  '',
  '![八张样卡正视对照](optical-regression/front.png)',
  '',
  '## 分批生产',
  '',
  '|批次|系列|版别|已渲染面|模拟面|技术合格图源|关联面|本机切换|',
  '|---|---:|---:|---:|---:|---:|---:|---|',
  ...series,
  '',
  '关联面包含其他系列共用同一图源的面。已启用数量按本机索引与已验证的暂存项逐一比对。图源待查、需换源或遮罩不合格时不切换。无合格图源的系列保留临时展版和资料卡。',
  '',
  '## 历次三轮压力测试',
  '',
  '以下是独立运行的历史报告，未绑定本次换源后的卡面指纹。',
  '',
  '每行依次列出首次开包所在轮、两次预热后轮次。前三个指标均为毫秒。每轮开 20 包、依次聚焦 24 张卡、检视 30 张。桌面帧间隔 P95 目标 20 毫秒，触屏模拟为 33.3 毫秒，聚焦后等待两个动画帧的 P95 目标 100 毫秒。',
  '',
  '|环境|开包 P95|检视 P95|移焦双帧 P95|长帧超过 100 毫秒的次数|结论|',
  '|---|---|---|---|---|---|',
  ...perf,
  '',
  '测试使用本机无头 Chrome。并行任务、首次解码和图形初始化会影响测量。手机实机、持续发热、校色显示器和同版动态实物仍需独立复核。',
  '',
  '[操作与返工步骤](../../docs/CARD_ART_QUALITY.md)',
  '',
];
writeFileSync('var/qa/acceptance.md', report.join('\n'));
console.log('var/qa/acceptance.md');
