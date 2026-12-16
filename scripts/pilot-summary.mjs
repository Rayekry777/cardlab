import { readFileSync, writeFileSync } from 'node:fs';
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const root = 'var/qa/pilot/';
const { pilot, stats } = json(root + 'results.json');
const { rows, summary } = json('var/cardlab/audit/current.json');
const masters = Object.values(json('static/previews/nba-local/masters/index.json'));
const selected = pilot.map((label) => rows.find((r) => r.key === label.split(' ')[0] && r.pilot));
const titles = ['Base', 'Refractor', 'Prism Refractor', 'Tall Tales', 'Tall Tales · SuperFractor'];
const prompts = [
  '对比白边、球衣号码与背面统计表。',
  '核对暗部层次和背面的 REFRACTOR 标记。',
  '检查原片固定彩光与动态高光是否叠加。',
  '核对标题纹理、脚部边界及背面文字。',
  '核对金色边框与印号区域，背面不借用普通版。',
];
const tiles = selected.map((r, i) => {
  const ref = masters.find((x) => x.face === r.key);
  const image = r.files.find(
    (f) =>
      f.includes('/masters/') && /^\/previews\/nba-local\/masters\/[a-f0-9]{64}\.webp$/.test(f),
  );
  const src = r.files[0];
  const original =
    src && /^[\/a-z0-9._-]+$/i.test(src) && !src.includes('..') ? '../../../static' + src : '';
  const label = r.simulated ? '临时模拟' : r.type === 'product-promotion' ? '宣传图' : '实拍校正';
  return `<div><button class="picture" data-proof="${i}.jpg" data-hd="${image ? '../../../static' + image : ''}" data-raw="${original}" aria-label="${titles[Math.floor(i / 2)]} ${i % 2 ? '背面' : '正面'}"><img src="${i}.jpg" alt="${label}"></button>
 <div class="side">${i % 2 ? '背面' : '正面'} · <span class="${r.simulated || r.type === 'product-promotion' || r.issues.length ? 'flag' : ''}">${label}</span></div>
 <small>${ref ? '源图短边 ' + ref.sourcePixels + ' px' : '待补同版原件'}</small></div>`;
});
writeFileSync(
  root + 'index.html',
  `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>CardLab 1.1 · 五张样卡</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#101820;color:#f8f7f2;font:15px/1.55 system-ui,sans-serif}main{width:min(1330px,94vw);margin:4vh auto}small,p{color:#b2c3ce}b,.flag{color:#e2f8b9}h1{font-size:clamp(28px,4vw,50px);line-height:1.1;margin:18px 0}h2{font-size:21px;margin:0 0 15px}header,footer{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px}header{letter-spacing:.12em}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(380px,100%),1fr));gap:18px;margin:24px 0}article{padding:19px;border:1px solid #344450;border-radius:15px;background:#182530}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.picture{width:100%;padding:0;background:transparent;border:none;cursor:zoom-in}.picture img{display:block;width:100%;aspect-ratio:5/7;object-fit:contain;border-radius:5px}.side{margin-top:6px}article p{font-size:14px;margin-bottom:0}button{cursor:pointer;padding:9px 16px;background:#253744;border:1px solid #516371;border-radius:7px;color:white;font-size:14px}button[aria-pressed=true]{background:#e2f8b9;color:#101820}button:disabled{opacity:.4}dialog{border:0;padding:10px;background:#101820;color:#fff;border-radius:10px;max-height:98vh;max-width:98vw}dialog::backdrop{background:#03090dE8}#enlarge{display:block;height:75vh;max-width:92vw;object-fit:contain;margin:12px auto;cursor:zoom-in}#enlarge.full{height:auto;max-width:none;cursor:zoom-out}dialog header{position:sticky;top:0;background:#101820;padding:5px}
</style><main><header><b>CARDLAB　/　1.1</b>LOCAL PROOF　·　05 CARDS</header>
<h1>Cooper Flagg　样卡对照</h1>
<p>点任一面，对比页面截图、检视母版和输入原图。再次点击大图查看原尺寸。截图用于确认版式，细节请以母版和原图为准。</p>
<section>${titles.map((title, i) => `<article><small>0${i + 1}　/　${i < 3 ? '#251' : 'TT-16'}</small><h2>${title}</h2><div class="pair">${tiles[2 * i] + tiles[2 * i + 1]}</div><p>${prompts[i]}</p></article>`).join('')}</section>
<footer><small>清单 ${stats.faces} 面 · 临时模拟 ${summary.decisions.simulated} 面 · 逐面签核仍在进行</small><small>本机审查材料　/　不随公开站点分发</small></footer>
<dialog><header><button data-mode="proof">截图</button><button data-mode="hd">高清母版</button><button data-mode="raw">原图</button><button id="close">关闭</button></header><img id="enlarge" alt="检视图"></dialog></main>
<script>
const dlg=document.querySelector('dialog'),img=document.getElementById('enlarge'),tabs=[...document.querySelectorAll('[data-mode]')];
let current;
function load(mode){img.classList.remove('full');img.src=current[mode];tabs.forEach(t=>{t.disabled=!current[t.dataset.mode];t.setAttribute('aria-pressed',String(t.dataset.mode===mode))})}
tabs.forEach(t=>t.onclick=()=>load(t.dataset.mode));document.querySelectorAll('.picture').forEach(b=>b.onclick=()=>{current=b.dataset;load(current.hd?'hd':'proof');dlg.showModal()});img.onclick=()=>img.classList.toggle('full');document.getElementById('close').onclick=()=>dlg.close();
</script></html>`,
);
