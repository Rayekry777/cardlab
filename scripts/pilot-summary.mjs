import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { evidenceKey } from './art-batches.mjs';
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const esc = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const root = 'var/qa/pilot/';
const { pilot, stats, evidence } = json(root + 'results.json');
const proof = 'var/qa/optical-regression/report.json';
const optics = existsSync(proof) ? json(proof) : null;
const lightbox =
  evidence && optics?.passed && optics.evidence === evidence
    ? readFileSync('scripts/pilot-lightbox.html', 'utf8')
    : '';
const audit = json('var/cardlab/audit/current.json');
if (evidence !== evidenceKey(audit)) throw Error('Refresh the pilot screenshots before reporting');
const { rows, summary } = audit;
const prior = existsSync('var/qa/round-one/results.json')
  ? json('var/qa/round-one/results.json').pilot
  : [];
const masters = Object.values(json('static/previews/nba-local/masters/index.json'));
const selected = pilot.map((label) => rows.find((r) => r.key === label.split(' ')[0] && r.pilot));

const baseline = 'var/qa/optical-baseline/';
const originalRows = existsSync(baseline + 'manifest.json')
  ? json(baseline + 'manifest.json').rows
  : [];
const panels = selected.map((r, i) => {
  if (!r) throw Error('Unknown pilot row ' + i);
  const was = originalRows.findIndex((x) => x.key === r.key);
  const before =
    was >= 0 && existsSync(baseline + was + '.png') ? '../optical-baseline/' + was + '.png' : null;
  const master = masters.find((x) => x.face === r.key);
  const previous = prior.findIndex((s) => s.split(' ')[0] === r.key);
  const first =
    previous >= 0 && existsSync('var/qa/round-one/' + previous + '.png')
      ? '../round-one/' + previous + '.png'
      : null;
  const decision = r.decision?.hash === r.hash ? r.decision : undefined;
  const conclusion = !decision
    ? '待复核'
    : decision.state === 'fix'
      ? '返工'
      : r.simulated || r.press !== 'pass'
        ? '仅通过展示检查'
        : '通过展示检查';
  const source = r.files.find((f) => f.includes('/masters/'));
  const file = (url) =>
    url && /^\/[a-zA-Z0-9./_-]+$/.test(url) && !url.includes('..') ? '../../../static' + url : null;
  const link = (url, text) =>
    url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${text}</a>` : '';
  const status = r.simulated
    ? '临时模拟'
    : r.type === 'product-promotion'
      ? '宣传参考'
      : r.press === 'pass'
        ? '实拍 · 过检'
        : r.press === 'replace'
          ? '实拍 · 待换源'
          : '实拍 · 待查';
  const pic = (url, name) =>
    `<figure>${url ? `<a href="${esc(url)}"><img loading="lazy" alt="${esc(r.key)}" src="${esc(url)}"/></a>` : '未保存'}<figcaption>${name}</figcaption></figure>`;
  return `<article data-side="${r.key.split('/')[1]}"><h3>${esc(r.name)} <small>${i % 2 ? '背面' : '正面'}</small></h3>
 <code>${esc(r.key)}</code><section>${pic(first ?? before, first ? '精修前' : '基线')}${pic(i + '.png', '当前')}</section>
 <p><strong>${conclusion}</strong>　${esc(decision?.reviewer ?? '')}</p>
 <p>${esc(decision?.note ?? '')}</p>
 <strong>${status}</strong> · ${esc(r.goal ?? '')}<p>${link(file(r.files[0]), '参考素材')}${link(file(source), '参考母版')} ${master ? master.sourcePixels + ' px 有效短边' : ''}</p>
 <small>${first ? link(before, '早期基线') : ''} ${esc(r.issues.join(' · '))}</small></article>`;
});
writeFileSync(
  root + 'index.html',
  `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>CardLab 棚拍校样</title>
<style>
*{box-sizing:border-box}body{background:#0e1519;color:#e8edea;font:15px/1.5 system-ui,sans-serif;margin:auto;max-width:1500px;padding:3vw}header{display:flex;align-items:center;flex-wrap:wrap;gap:12px}h1{flex:1;min-width:220px;font-size:26px}button{cursor:pointer;background:#233239;color:white;border:0;padding:10px 14px;border-radius:6px}button[aria-pressed=true]{color:#0e181d;background:#bdf2cc}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,470px),1fr));gap:16px}article{background:#19232b;padding:20px;border-radius:14px}section{display:flex;gap:10px;margin:15px 0}figure{margin:0;flex:1;text-align:center}img{width:100%;height:auto;display:block;border-radius:6px}strong,a{color:#a7ecc4}p a{margin-right:16px}figcaption,small,code{color:#9aafbb}code{overflow-wrap:anywhere}h3{font-size:20px;margin:0}h3 small{float:right;font-size:14px}p{margin:8px 0 14px}</style>
<header><h1>CardLab　棚拍校样</h1><button data-mode="both" aria-pressed="true">全部</button><button data-mode="front">正面</button><button data-mode="back">背面</button></header>
<p>${selected.length / 2} 个版别 · ${selected.length} 个面　/　全库 ${stats.faces.toLocaleString('en-US')} 面，临时模拟 ${summary.decisions.simulated.toLocaleString('en-US')} 面。基线与当前均为检视截图，点击查看。仅供本机复核。</p>
${lightbox}<main>${panels.join('')}</main><script>for(const btn of document.querySelectorAll('button[data-mode]'))btn.onclick=()=>{for(const b of document.querySelectorAll('button[data-mode]'))b.setAttribute('aria-pressed',String(b===btn));for(const a of document.querySelectorAll('article'))a.hidden=btn.dataset.mode!=='both'&&a.dataset.side!==btn.dataset.mode}</script></html>`,
);
