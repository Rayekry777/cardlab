<script lang="ts">
  import { onMount } from 'svelte';
  import release from '../hobby/data/v1.json';
  import { rules, levels, revealTier } from '../experience/reveal';
  import { materialOf } from '../render/material';
  import { templates } from '../cards/templates';
  import { displayCard } from '../nba-catalog';
  import { renderDesign, newDesign, preparePhoto, type Design } from './project';
  import { readLocal, writeAdmin } from './store';
  import HoloCard from '../experience/HoloCard.svelte';
  let {
    notice,
    projects,
    add,
  }: { notice: (s: string) => void; projects: Design[]; add: (p: Design[]) => void } = $props();
  let policy = $state(rules());
  let series = $state('base-cards'),
    variant = $state('base'),
    num = $state('1'),
    draft = $state(0),
    list = $state.raw<Design[]>([]);
  const editions = $derived(release.events.filter((e) => e.group === series));
  const players = $derived(
    Object.entries(release.groups[series as keyof typeof release.groups]) as [
      string,
      (string | boolean | null)[],
    ][],
  );
  const athlete = $derived(players.find((row) => row[0] === num)?.[1] ?? players[0][1]);
  const id = $derived(variant + ':' + num);
  const chosen = $derived(projects[draft] ?? projects[0]);
  const existing = $derived(list.find((c) => c.id === id));
  const queue = $derived(
    players.map(([number, person]) => {
      const card = displayCard({
        id: variant + ':' + number,
        name: String(person[0]),
        team: String(person[1] ?? ''),
        number,
        material: /prism|superfractor/.test(variant)
          ? 'prism'
          : /fractor|speckle/.test(variant)
            ? 'refractor'
            : 'chrome',
        subtitle: editions.find((v) => v.id === variant)?.label ?? '',
      });
      return {
        card,
        state: list.some((x) => x.id === card.id)
          ? '已发布'
          : projects.some((x) => x.edition === card.id)
            ? '待复核'
            : !card.frontUrl || card.imageKind === 'record'
              ? '缺图'
              : card.derivedVisual
                ? '模拟'
                : '实拍',
      };
    }),
  );
  const original = $derived(queue.find((q) => q.card.id === id)?.card ?? queue[0].card);
  let working = $state(false),
    filter = $state('全部');
  const filtered = $derived(queue.filter((x) => filter === '全部' || x.state === filter));
  onMount(() => {
    void readLocal<Design[]>('official-designs').then((d) => (list = d ?? []));
  });
  function change(group: string) {
    series = group;
    variant = release.events.find((e) => e.group === group)!.id;
    num = Object.keys(release.groups[group as keyof typeof release.groups])[0];
  }
  async function publish(remove = false) {
    try {
      if (
        !remove &&
        (!chosen.source ||
          (chosen.aiLayers && Object.keys(chosen.aiLayers).length > 0 && chosen.edition !== id) ||
          (chosen.edition && chosen.edition !== id) ||
          chosen.name !== athlete[0] ||
          chosen.number !== num)
      )
        throw Error('人物、卡号必须匹配，AI 工程还须绑定当前正式版别');
      const next = list.filter((item) => item.id !== id);
      if (!remove) next.push({ ...chosen, id, updated: Date.now() });
      await writeAdmin(next, list);
      list = next;
      if (typeof BroadcastChannel !== 'undefined') {
        const bus = new BroadcastChannel('cardlab-pack-table');
        bus.postMessage('art');
        bus.close();
      }
      notice(remove ? '已恢复默认展示' : '已发布至本地卡池 · 开包台已收到更新通知');
    } catch (e) {
      notice(String(e));
    }
  }
  async function copyCard(card: typeof original, index: number) {
    const source =
      card.layerMasterUrl ?? card.layerUrl ?? card.masterUrl ?? card.frontPrintUrl ?? card.frontUrl;
    if (!source) throw Error('此版别无图，请先在制卡页导入');
    const p = newDesign();
    const mask = card.layerMask ?? card.inkMaskUrl;
    const local = mask ? await preparePhoto(mask, false, true) : undefined;
    return {
      ...p,
      edition: card.id,
      number: card.number,
      name: card.name,
      caption: card.subtitle.slice(0, 52),
      color: templates[index].color,
      series: index,
      layered: !!card.layerUrl,
      label: !!card.layerUrl,
      source: await preparePhoto(source, false, true),
      ...(card.backUrl && !card.backSimulated
        ? {
            referenceBack: await preparePhoto(
              card.backMasterUrl ?? card.backPrintUrl ?? card.backUrl,
              false,
              true,
            ),
          }
        : {}),
      mask: local,
      finish: materialOf(card),
      tier: revealTier(card.id.split(':')[0], policy),
    };
  }
  async function create(batch = false) {
    if (working) return;
    working = true;
    const index = templates.findIndex((t) => t.group === series);
    const tasks = batch
      ? filtered
          .filter((q) => q.state === '实拍' || q.state === '模拟')
          .slice(0, 10)
          .map((q) => q.card)
      : [original];
    const failed: string[] = [];
    for (const card of tasks) {
      try {
        add([await copyCard(card, index)]);
      } catch {
        failed.push(card.number);
      }
    }
    draft = 0;
    working = false;
    notice(
      '建立 ' +
        (tasks.length - failed.length) +
        ' 份工程，切换到制卡页可继续精修' +
        (failed.length ? ' · 需补图 ' + failed.join('、') : ''),
    );
  }
</script>

<div class="wrap admin">
  <h1>本机管理工作台</h1>
  {#if import.meta.env.DEV}{#await import('./Review.svelte') then module}<module.default
      />{/await}{/if}
  <p>配置正式版别的本地演出与模拟图层。抽取概率保持不变，实拍图按现有审核管线导入。</p>
  <div class="layout">
    <section class="panel">
      <h2>01　系列与版别</h2>
      <label>
        系列<select value={series} onchange={(e) => change(e.currentTarget.value)}>
          {#each templates as t}<option value={t.group}>{t.name}</option>{/each}
        </select>
      </label>
      <label>
        版别<select bind:value={variant}>
          {#each editions as e}<option value={e.id}>{e.label} · {e.ratio}</option>{/each}
        </select>
      </label>
      <label>
        卡号<select bind:value={num}>
          {#each players as row}<option value={row[0]}>#{row[0]}　{row[1][0]}</option>{/each}
        </select>
      </label>
      <p>{players.length} 张 × {editions.length} 种版别 · 当前已发布 {list.length} 张</p>
      <button disabled={working} onclick={() => create()}>从当前卡面建立工程</button>
      <h2>02　演出分级</h2>
      <label>
        手动揭晓门槛（每 N 包）<input
          type="number"
          min="1"
          max="999999"
          bind:value={policy.threshold}
        />
      </label>
      <label>
        当前版别<select
          value={policy.override[variant] ?? -1}
          onchange={(e) => {
            const k = +e.currentTarget.value;
            if (k < 0) delete policy.override[variant];
            else policy.override[variant] = k;
          }}
        >
          <option value={-1}>自动分级</option>{#each levels as l, i}<option value={i}>
              {l}
            </option>{/each}
        </select>
      </label>
      <button
        disabled={!policy.threshold || policy.threshold < 1}
        onclick={() => {
          localStorage.setItem('cardlab:show', JSON.stringify(policy));
          notice('配置已保存，下一包生效');
        }}
      >
        保存演出规则
      </button>
    </section>
    <section class="panel">
      <h2>当前卡面</h2>
      <div class="sample"><HoloCard card={existing ? renderDesign(existing) : original} /></div>
      <p>
        {existing
          ? '本机模拟成品'
          : original.derivedVisual
            ? '模拟效果'
            : original.frontUrl
              ? '现有素材'
              : '资料占位'} · {id}
      </p>
    </section>
    <section class="panel">
      <h2>03　复核和发布</h2>
      <label>
        选择制卡工程<select bind:value={draft}>
          {#each projects as p, i}<option value={i}>{p.name} · #{p.number}</option>{/each}
        </select>
      </label>
      <div class="sample"><HoloCard card={renderDesign(chosen)} /></div>
      <p>
        检查姓名、卡号、边缘和文字后发布。缺图时应用模拟卡面，已有实拍默认仅应用材质和分区。采用 AI
        正面或自定义背图后，对应面以临时模拟展示。
      </p>
      <button class="primary" onclick={() => publish()}>确认并发布</button>
      {#if existing}<button onclick={() => publish(true)}>移除覆盖</button>{/if}
    </section>
  </div>
  <section class="panel review">
    <div class="row">
      <h2>04　版别复核队列 · {filtered.length} 张</h2>
      <button disabled={working} onclick={() => create(true)}>
        {working ? '生成中…' : '生成下一批工程（最多 10 张）'}
      </button>
    </div>
    <p>只处理尚未建工程的实拍或模拟卡面。中断后继续会跳过已生成项。缺图须补充本地素材。</p>
    <div class="filters">
      {#each ['全部', '实拍', '模拟', '缺图', '待复核', '已发布'] as tag}<button
          class:primary={filter === tag}
          onclick={() => (filter = tag)}
        >
          {tag}
        </button>{/each}
    </div>
    <div class="queue">
      {#each filtered as row}
        <button
          onclick={() => {
            num = row.card.number;
            draft = Math.max(
              0,
              projects.findIndex((d) => d.edition === row.card.id),
            );
          }}
        >
          <small>{row.state} · #{row.card.number}</small>
          {row.card.name}
        </button>
      {/each}
    </div>
  </section>
</div>

<style>
  .review {
    margin-top: 16px;
  }
  .filters,
  .queue {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    margin-top: 12px;
  }
  .queue {
    max-height: 270px;
    overflow: auto;
  }
  .queue button {
    text-align: left;
    flex: 1 1 200px;
  }
  .queue small {
    display: block;
  }
  .layout {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px;
  }
  .sample {
    width: 80%;
    margin: 24px auto;
  }
  h2:not(:first-child) {
    margin-top: 25px;
  }
  @media (max-width: 780px) {
    .layout {
      grid-template-columns: 1fr;
    }
  }
</style>
