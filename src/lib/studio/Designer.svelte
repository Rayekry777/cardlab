<script lang="ts">
  import { templates } from '../cards/templates';
  import { levels } from '../experience/reveal';
  import HoloCard from '../experience/HoloCard.svelte';
  import { finishes } from '../render/material';
  import { renderDesign, preparePhoto, detect, newDesign, type Design } from './project';
  import Assist from './Assist.svelte';
  import type { Candidate } from './tasks';
  import { originalData } from './project';
  import MaskEditor from './MaskEditor.svelte';
  let {
    projects,
    refreshEdition,
    prepareTask,
    adopt,
    published,
    selected = $bindable(),
    update,
    add,
    remove,
    notice,
    saveFile,
  }: {
    projects: Design[];
    published: Design[];
    refreshEdition: (p: Design) => void;
    prepareTask: (p: Design) => Promise<void>;
    adopt: (p: Design, next: Design, candidate: Candidate) => Promise<void>;
    selected: string;
    update: (p: Design) => void;
    add: (p: Design[]) => void;
    remove: (id: string) => void;
    notice: (s: string) => void;
    saveFile: (p: Design) => void;
  } = $props();
  const p = $derived(projects.find((d) => d.id === selected) ?? projects[0]);
  const card = $derived(renderDesign(p));
  let back = $state(false),
    shine = $state(true),
    mask = $state(''),
    busy = $state(''),
    file: HTMLInputElement;
  let history = $state.raw<Design[]>([]),
    future = $state.raw<Design[]>([]);
  let processing = $state(false),
    advanced = $state(true);
  const fields = ['gloss', 'roughness', 'relief', 'depth'] as const;
  const labels = ['反光强度', '粗糙度', '压纹深度', '视差幅度'];
  function patch(data: Partial<Design>, undo = true) {
    if (undo) {
      history = [...history.slice(-29), p];
      future = [];
    }
    update({ ...p, ...data, version: p.version + 1, updated: Date.now() });
  }
  async function applyCandidate(change: Partial<Design>, candidate: Candidate) {
    if (processing || busy) throw Error('请等当前图层处理完成后再应用');
    const before = p;
    await adopt(
      before,
      { ...before, ...change, version: before.version + 1, updated: Date.now() },
      candidate,
    );
    history = [...history.slice(-29), before];
    future = [];
  }
  function choose(id: string) {
    history = [];
    future = [];
    selected = id;
    back = false;
  }
  function undo(forward = false) {
    const list = forward ? future : history;
    if (!list.length) return;
    const next = list.at(-1)!;
    if (forward) {
      history = [...history, p];
      future = future.slice(0, -1);
    } else {
      future = [...future, p];
      history = history.slice(0, -1);
    }
    update({ ...next, updated: Date.now(), version: p.version + 1 });
  }
  function duplicate() {
    const clone = {
      ...p,
      id: crypto.randomUUID(),
      name: p.name + ' II',
      version: 1,
      updated: Date.now(),
    };
    add([clone]);
    choose(clone.id);
  }
  async function load(input: HTMLInputElement, kind: 'source' | 'back' | 'texture' | 'batch') {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length) return;
    processing = true;
    const failed: string[] = [];
    try {
      for (const [i, f] of files.entries()) {
        busy = '处理 ' + (i + 1) + ' / ' + files.length + ' · ' + f.name;
        try {
          const src = await preparePhoto(f, kind !== 'back');
          if (kind === 'back' || kind === 'texture') {
            patch({ [kind]: src });
            if (kind === 'back') back = true;
            continue;
          }
          const matte = await detect(src).catch(() => {
            failed.push(f.name);
            return undefined;
          });
          const data = {
            source: src,
            original: await originalData(f),
            mask: matte,
            hand: undefined,
            foil: undefined,
            layered: !!matte,
            label: !!matte,
            x: 0,
            y: 0,
            zoom: 1,
          };
          if (kind === 'batch') {
            const item = {
              ...newDesign(projects.length + 1),
              ...data,
              name: f.name.replace(/\.[^.]+$/, '').slice(0, 56),
            };
            add([item]);
            choose(item.id);
          } else {
            patch(data);
            back = false;
          }
        } catch {
          failed.push(f.name);
        }
      }
      notice(
        failed.length ? '需复核或换源 · ' + failed.join('、') : '处理完成 · 人物边缘可继续精修',
      );
    } finally {
      processing = false;
      busy = '';
    }
  }
  async function repeat(onlyMissing = false) {
    processing = true;
    let ok = 0,
      review = 0;
    for (const item of projects) {
      if (!item.source || item.locked || (onlyMissing && (item.hand || item.mask))) continue;
      busy = '重算 · ' + item.name;
      try {
        const auto = await detect(item.source);
        update({ ...item, mask: auto, version: item.version + 1, updated: Date.now() });
        ok++;
      } catch {
        review++;
      }
    }
    processing = false;
    busy = '';
    notice('更新 ' + ok + ' 张，需复核 ' + review + ' 张，已保留手工遮罩');
  }
</script>

<div class="work">
  <aside class="library panel">
    <div class="row">
      <h2>我的卡片 <small>{projects.length}</small></h2>
      <button
        disabled={processing}
        onclick={() => {
          const item = newDesign(projects.length + 1);
          add([item]);
          choose(item.id);
        }}
      >
        ＋ 新建
      </button>
    </div>
    <div class="items">
      {#each projects as item (item.id)}
        <button
          class="item"
          class:active={p.id === item.id}
          disabled={processing}
          onclick={() => choose(item.id)}
        >
          <span class="thumb" style:background={item.color}>
            <img src={item.source ?? renderDesign(item).frontUrl} alt="" />
          </span><span>
            <b>{item.name || '未命名'}</b><small>
              {item.source && !item.hand && !item.mask ? '待复核 · ' : ''}{finishes[
                item.finish.kind
              ]} · #{item.number}
            </small>
          </span>
        </button>
      {/each}
    </div>
    <div class="actions">
      <button disabled={processing} onclick={() => file.click()}>批量导入</button>
      <input
        type="file"
        hidden
        multiple
        bind:this={file}
        accept="image/png,image/webp,image/jpeg"
        onchange={(e) => load(e.currentTarget, 'batch')}
      />
      <button disabled={processing} onclick={() => repeat()}>重算分区</button>
      <button class="retry" disabled={processing} onclick={() => repeat(true)}>仅重试待复核</button>
      <button disabled={processing} onclick={duplicate}>复制卡片</button>
      <button
        disabled={processing || projects.length <= 1}
        onclick={() => {
          if (confirm('删除这份创作工程？已发行的卡片仍保留。')) {
            remove(p.id);
            choose('');
          }
        }}
      >
        删除工程
      </button>
    </div>
  </aside>
  <section class="preview">
    <div class="row top">
      <span class="eyebrow">LIVE PREVIEW　/　{back ? '02' : '01'}</span><button
        onclick={() => (shine = !shine)}
      >
        {shine ? '关闭反光' : '开启反光'}
      </button>
    </div>
    <div class="object">
      <HoloCard {card} showBack={back} foilEnabled={shine} onactivate={() => (back = !back)} />
    </div>
    <div class="bottom">
      <span>{busy || '拖动看光　·　轻触翻面'}</span>
      <div class="row">
        <button onclick={() => (back = !back)}>{back ? '查看正面' : '查看背面'}</button><button
          onclick={() => saveFile(p)}
        >
          导出工程
        </button>
      </div>
    </div>
  </section>
  <fieldset class="panel props" disabled={processing}>
    <div class="pair">
      <button class:primary={!advanced} aria-pressed={!advanced} onclick={() => (advanced = false)}>
        自动生成
      </button><button
        class:primary={advanced}
        aria-pressed={advanced}
        onclick={() => (advanced = true)}
      >
        专业精修
      </button>
    </div>
    <div class="row">
      <h2>卡面设计</h2>
      <div>
        <button disabled={!history.length} onclick={() => undo()}>撤销</button>
        <button disabled={!future.length} onclick={() => undo(true)}>重做</button>
      </div>
    </div>
    <div class="pair">
      <label class="upload primary">
        {p.source ? '替换正面' : '上传正面'}<input
          hidden
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onchange={(e) => load(e.currentTarget, 'source')}
        />
      </label>
      <label class="upload">
        上传背面<input
          hidden
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onchange={(e) => load(e.currentTarget, 'back')}
        />
      </label>
    </div>
    {#if p.back}<button
        onclick={() => {
          patch({ back: undefined });
          back = true;
        }}
      >
        恢复系列卡背
      </button>{/if}
    {#key p.id}<Assist {p} {applyCandidate} {prepareTask} {notice} />{/key}
    {#if !advanced}<p>
        上传图片后在本机自动提取人物。选择系列和工艺即可制卡，切换专业精修可调整人物边缘、文字与反光分区。
      </p>{/if}
    <label>
      名称<input
        aria-label="卡片名称"
        maxlength="56"
        value={p.name}
        oninput={(e) => patch({ name: e.currentTarget.value })}
      />
    </label>
    <div class="pair">
      <label>
        卡号<input
          maxlength="16"
          value={p.number}
          oninput={(e) => patch({ number: e.currentTarget.value })}
        />
      </label><label>
        副标题<input
          maxlength="52"
          value={p.caption}
          oninput={(e) => patch({ caption: e.currentTarget.value })}
        />
      </label>
    </div>
    <label>
      系列模板<select
        value={p.series}
        onchange={(e) => {
          const series = +e.currentTarget.value;
          patch({ series, color: templates[series].color });
        }}
      >
        {#each templates as t, i}<option value={i}>{t.name}</option>{/each}
      </select>
    </label>
    <div class="pair">
      <label>
        背景<input
          type="color"
          value={p.color}
          oninput={(e) => patch({ color: e.currentTarget.value })}
        />
      </label>
      <label>
        金属底色<input
          type="color"
          value={p.finish.tint}
          oninput={(e) => patch({ finish: { ...p.finish, tint: e.currentTarget.value } })}
        />
      </label>
    </div>
    <div class="row">
      <label>
        <input
          type="checkbox"
          checked={p.layered}
          onchange={() => patch({ layered: !p.layered })}
        /> 立体分层
      </label><label>
        <input type="checkbox" checked={p.label} onchange={() => patch({ label: !p.label })} /> 铭牌文字
      </label>
    </div>
    <details open>
      <summary>光学材质</summary>
      <label>
        工艺<select
          value={p.finish.kind}
          onchange={(e) => patch({ finish: { ...p.finish, kind: +e.currentTarget.value } })}
        >
          {#each finishes as name, i}<option value={i}>{name}</option>{/each}
        </select>
      </label>
      {#if advanced}
        {#each fields as field, i}
          <label class="range">
            {labels[i]}<input
              type="range"
              min="0"
              max="1"
              step=".01"
              value={p.finish[field]}
              oninput={(e) => patch({ finish: { ...p.finish, [field]: +e.currentTarget.value } })}
            /><small>{Math.round(p.finish[field] * 100)}</small>
          </label>
        {/each}
        <label class="upload">
          导入压纹图<input
            type="file"
            hidden
            accept="image/png,image/jpeg,image/webp"
            onchange={(e) => load(e.currentTarget, 'texture')}
          />
        </label>
      {/if}
    </details>
    {#if advanced}
      <details open>
        <summary>分区与排版</summary>
        <div class="pair">
          <button disabled={!p.source} onclick={() => (mask = 'ink')}>人物遮罩</button><button
            disabled={!p.source}
            onclick={() => (mask = 'foil')}
          >
            闪膜遮罩
          </button>
        </div>
        <label>
          <input type="checkbox" checked={p.locked} onchange={() => patch({ locked: !p.locked })} /> 锁定自动分区
        </label>
        {#if p.hand}<button onclick={() => patch({ hand: undefined })}>恢复自动轮廓</button>{/if}
        {#each ['x', 'y', 'zoom', 'labelY'] as k, i}
          {@const key = k as 'x' | 'y' | 'zoom' | 'labelY'}
          <label class="range">
            {['水平位置', '垂直位置', '主体缩放', '文字位置'][i]}<input
              type="range"
              min={i === 2 ? 0.5 : i === 3 ? -300 : -20}
              max={i === 2 ? 1.35 : i === 3 ? 28 : 20}
              step={i === 2 ? 0.01 : 1}
              value={p[key]}
              oninput={(e) => patch({ [key]: +e.currentTarget.value })}
            /><small>{p[key]}</small>
          </label>
        {/each}
        <button onclick={() => patch({ x: 0, y: 0, zoom: 1, labelY: 0 })}>重置位置</button>
      </details>
    {/if}
    <details open>
      <summary>发行属性</summary>
      {#if published.some((x) => x.id === p.id)}
        <button class="primary wide" onclick={() => refreshEdition(p)}>更新已发行卡面</button>
        <p>同步到私人收藏与已发卡包，原批次的抽取规则、印号和揭晓等级保持不变。</p>
      {/if}
      <label>
        演出等级<select value={p.tier} onchange={(e) => patch({ tier: +e.currentTarget.value })}>
          {#each levels as l, i}<option value={i}>{l}</option>{/each}
        </select>
      </label>
      <label>
        卡组<input
          maxlength="30"
          value={p.group}
          oninput={(e) => patch({ group: e.currentTarget.value })}
        />
      </label>
      <div class="pair">
        <label>
          抽取权重<input
            type="number"
            min="1"
            value={p.weight}
            onchange={(e) => patch({ weight: Math.max(1, +e.currentTarget.value) })}
          />
        </label><label>
          限量（0 不限）<input
            type="number"
            min="0"
            max="99999"
            value={p.supply}
            onchange={(e) =>
              patch({ supply: Math.min(99999, Math.max(0, Math.floor(+e.currentTarget.value))) })}
          />
        </label>
      </div>
    </details>
  </fieldset>
</div>
{#if mask && p.source}
  <MaskEditor
    source={p.source}
    initial={mask === 'foil' ? p.foil : (p.hand ?? p.mask)}
    foil={mask === 'foil'}
    cancel={() => (mask = '')}
    apply={(value) => {
      patch(mask === 'foil' ? { foil: value } : { hand: value, layered: true });
      mask = '';
    }}
  />
{/if}

<style>
  .work {
    display: grid;
    grid-template-columns: 236px minmax(0, 1fr) 307px;
    gap: 12px;
    height: 100%;
    padding: 12px;
  }
  .library {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .items {
    overflow: auto;
    flex: 1;
  }
  .item {
    display: flex;
    align-items: center;
    text-align: left;
    gap: 10px;
    width: 100%;
    margin-bottom: 6px;
  }
  .item span {
    min-width: 0;
  }
  .item b {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    margin-bottom: 5px;
  }
  .item.active {
    background: #323e4d;
    outline: 1px solid #637589;
    outline-offset: -1px;
  }
  .thumb {
    width: 36px;
    height: 50px;
    flex: none;
    border-radius: 3px;
    overflow: hidden;
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .retry {
    grid-column: 1/-1;
    order: 2;
  }
  .actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 5px;
  }
  .preview {
    position: relative;
    display: grid;
    place-items: center;
    min-width: 0;
    background: radial-gradient(ellipse, #314056 0%, #151f2e 55%, #101722 100%);
    border-radius: 16px;
    overflow: hidden;
  }
  .top {
    position: absolute;
    top: 16px;
    left: 18px;
    right: 18px;
  }
  .object {
    width: min(65%, 40vh);
    filter: drop-shadow(0 28px 22px #040a166b);
  }
  .bottom {
    position: absolute;
    bottom: 18px;
    display: grid;
    gap: 10px;
    text-align: center;
    color: #bac8d6;
    font-size: 12px;
  }
  .props {
    margin: 0;
    min-width: 0;
  }
  @media (max-width: 1050px) {
    .work {
      grid-template-columns: minmax(0, 1fr) 290px;
      grid-template-rows: 146px 1fr;
    }
    .library {
      grid-column: 1/-1;
      display: grid;
      grid-template-columns: 122px 1fr 180px;
      align-items: center;
    }
    .items {
      display: flex;
      gap: 6px;
    }
    .item {
      width: 154px;
      flex-shrink: 0;
    }
    .object {
      width: min(52%, 30vh);
    }
  }
  @media (max-width: 720px) {
    .work {
      display: flex;
      flex-direction: column;
      height: auto;
    }
    .library {
      display: flex;
      align-items: stretch;
      gap: 6px;
    }
    .actions {
      grid-template-columns: repeat(4, 1fr);
    }
    .preview {
      min-height: 520px;
      order: -1;
    }
    .object {
      width: 230px;
    }
    .props {
      overflow: visible;
    }
  }
</style>
