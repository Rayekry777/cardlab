<script lang="ts">
  import type { Design } from './project';
  import { preparePhoto } from './project';
  import {
    defaultRules,
    issue,
    simulate,
    total,
    validate,
    type Batch,
    type Rules,
    type Draft,
  } from '../issuance/engine';
  import { untrack } from 'svelte';
  let {
    projects,
    initial,
    saveDraft,
    publish,
    notice,
  }: {
    projects: Design[];
    initial?: Draft;
    saveDraft: (d: Draft) => void;
    publish: (batch: Batch, pool: Design[], trial: boolean) => Promise<void>;
    notice: (msg: string) => void;
  } = $props();
  let r = $state<Rules>(untrack(() => (initial ? structuredClone(initial.rules) : defaultRules())));
  let included = $state(
    untrack(
      () =>
        initial?.included.filter((id) => projects.some((p) => p.id === id)) ??
        projects.map((p) => p.id),
    ),
  );
  let last = untrack(() => JSON.stringify({ rules: r, included }));
  $effect(() => {
    const current = JSON.stringify({ rules: r, included });
    if (last !== current) {
      last = current;
      untrack(() => saveDraft(JSON.parse(current)));
    }
  });
  const pool = $derived(projects.filter((p) => included.includes(p.id)));
  const groups = $derived([...new Set(pool.map((p) => p.group))]);
  const size = $derived(r.slots.reduce((a, v) => a + v.count, 0));
  let busy = $state(false),
    stats = $state('');
  let error = $derived.by(() => {
    try {
      validate(r, pool);
      return '';
    } catch (e) {
      return (e as Error).message;
    }
  });
  async function run(action: 'issue' | 'preview' | 'simulation') {
    busy = true;
    try {
      const input = $state.snapshot(r);
      if (action === 'simulation') stats = simulate(input, pool);
      else await publish(issue(input, pool), pool, action === 'preview');
    } catch (e) {
      notice((e as Error).message);
    } finally {
      busy = false;
    }
  }
  function preset(rare: boolean) {
    r.slots = rare
      ? [
          { count: 3, group: '' },
          { count: 1, group: groups.at(-1) ?? '' },
        ]
      : [{ count: 4, group: '' }];
    stats = '';
  }
</script>

<div class="rules" oninput={() => (stats = '')}>
  <div class="panel">
    <h2>01　选择卡池</h2>
    <p>每张卡的权重、卡组与限量在制卡页设置。</p>
    {#each projects as p (p.id)}
      <label class="option">
        <input type="checkbox" value={p.id} bind:group={included} />
        <i style:background={p.color}></i><span>
          <b>{p.name}</b><small>
            {p.group} · 权重 {p.weight} · {p.supply ? '限量 /' + p.supply : '不限量'}
          </small>
        </span>
      </label>
    {/each}
  </div>
  <div class="panel">
    <h2>02　编排卡位</h2>
    <div class="pair">
      <button onclick={() => preset(false)}>标准四卡</button><button onclick={() => preset(true)}>
        三张＋指定组
      </button>
    </div>
    {#each r.slots as slot, i}
      {@const eligible = pool.filter((p) => !slot.group || p.group === slot.group)}
      {@const sum = eligible.reduce((a, p) => a + p.weight, 0)}
      <div class="slot">
        <div class="row">
          <b>卡位组 {i + 1}</b>
          <div>
            <button
              disabled={!i}
              onclick={() => {
                const a = r.slots.splice(i, 1);
                r.slots.splice(i - 1, 0, ...a);
              }}
            >
              上移
            </button>
            <button disabled={r.slots.length === 1} onclick={() => r.slots.splice(i, 1)}>
              移除
            </button>
          </div>
        </div>
        <div class="pair">
          <label>
            抽取范围<select bind:value={slot.group}>
              <option value="">全部</option>{#each groups as group}<option value={group}>
                  {group}
                </option>{/each}
            </select>
          </label>
          <label>张数<input type="number" min="1" max="12" bind:value={slot.count} /></label>
        </div>

        <small>
          初始概率 · {eligible
            .map((p) => p.name + ' ' + ((100 * p.weight) / sum).toFixed(1) + '%')
            .join(' / ') || '无候选'}
        </small>
      </div>
    {/each}
    <button disabled={size >= 12} onclick={() => r.slots.push({ group: '', count: 1 })}>
      ＋ 添加卡位组
    </button>
    <label><input type="checkbox" bind:checked={r.unique} /> 同包内同款不重复</label>
    <details open>
      <summary>连续开包保底</summary>
      <div class="pair">
        <label>
          指定卡组<select bind:value={r.guarantee}>
            <option value="">无</option>{#each groups as g}<option value={g}>{g}</option>{/each}
          </select>
        </label>
        <label>
          每 N 包至少 1 张<input type="number" min="0" max="10000" bind:value={r.window} />
        </label>
      </div>
      <small>填 0 关闭保底。跨盒累计，命中即重新计数。</small>
    </details>
    <details open>
      <summary>发行模式</summary>
      <label>
        <select aria-label="发行模式" bind:value={r.finite}>
          <option value={false}>无限模拟</option><option value={true}>有限发行</option>
        </select>
      </label>
      {#if r.finite}<div class="triple">
          <label>箱数<input type="number" min="1" bind:value={r.cases} /></label><label>
            每箱盒数<input type="number" min="1" bind:value={r.boxes} />
          </label><label>每盒包数<input type="number" min="1" bind:value={r.perBox} /></label>
        </div>
        <p>整批 {total(r)} 包 · {size * total(r)} 张，批内同款限量编号唯一。</p>{:else}<p>
          每包独立分配模拟印号，跨包可重复。
        </p>{/if}
    </details>
  </div>
  <div class="panel">
    <h2>03　包装与演出</h2>
    <div class="wrapper" style:--color={r.color}>
      {#if r.cover}<img src={r.cover} alt="包装插画" />{/if}
      <b>CardLab</b><strong>{r.name}</strong><span>{size} CARDS / PACK</span>
    </div>
    <label>卡包名称<input maxlength="32" bind:value={r.name} /></label>
    <div class="pair">
      <input aria-label="包装颜色" type="color" bind:value={r.color} /><label class="upload">
        包装插画<input
          type="file"
          hidden
          accept="image/jpeg,image/png,image/webp"
          onchange={async (e) => {
            const f = e.currentTarget.files?.[0];
            if (f)
              try {
                r.cover = await preparePhoto(f);
              } catch {
                notice('插画不可用');
              }
          }}
        />
      </label>
    </div>
    <label>
      揭晓风格<select bind:value={r.show}>
        <option value="classic">经典光谱</option><option value="flare">聚光爆发</option><option
          value="quiet"
        >
          轻量揭晓
        </option>
      </select>
    </label>
    {#if error}<p role="alert">{error}</p>{/if}
    <div class="pair">
      <button disabled={busy || !!error} onclick={() => run('simulation')}>概率模拟</button><button
        disabled={busy || !!error}
        onclick={() => run('preview')}
      >
        试开一包
      </button>
    </div>
    {#if stats}<p>{stats}</p>{/if}
    <button class="primary wide" disabled={busy || !!error} onclick={() => run('issue')}>
      发行私人卡包
    </button>
  </div>
</div>

<style>
  .rules {
    display: grid;
    grid-template-columns: minmax(212px, 1fr) minmax(315px, 1.6fr) minmax(265px, 1.15fr);
    gap: 14px;
    padding: 18px;
    max-width: 1330px;
    margin: auto;
    height: 100%;
  }
  .option {
    display: flex;
    gap: 10px;
    border-bottom: 1px solid #ffffff0d;
    padding: 12px 0;
    align-items: center;
    cursor: pointer;
  }
  .option i {
    height: 36px;
    width: 23px;
    border-radius: 3px;
  }
  .option b {
    display: block;
    margin-bottom: 4px;
    overflow-wrap: anywhere;
  }
  .slot {
    padding: 14px;
    border: 1px solid #ffffff19;
    margin: 15px 0;
    border-radius: 10px;
  }
  .wrapper {
    margin: 24px auto;
    width: 158px;
    aspect-ratio: 0.64;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    text-align: center;
    position: relative;
    background: linear-gradient(115deg, #fffa, transparent 15%, #15192eaa 55%, #fff5), var(--color);
    box-shadow: 0 15px 22px #060d2066;
    padding: 24px 8px;
    border-block: 10px double #fff7;
    text-shadow: 0 2px 3px #0a1723;
    color: #fff;
    isolation: isolate;
  }
  .wrapper img {
    width: 100%;
    height: 100%;
    position: absolute;
    inset: 0;
    object-fit: cover;
    z-index: -1;
    opacity: 0.68;
  }
  .wrapper strong {
    font-style: italic;
    font-size: 20px;
    overflow-wrap: anywhere;
  }
  .wrapper b {
    font-size: 25px;
    letter-spacing: -1px;
  }
  .wrapper span {
    font-size: 10px;
  }
  .triple {
    display: grid;
    gap: 8px;
    grid-template-columns: repeat(3, 1fr);
  }
  @media (max-width: 840px) {
    .rules {
      grid-template-columns: 1fr;
      height: auto;
    }
  }
</style>
