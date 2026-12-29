<script lang="ts">
  import type { AuditRow } from '../../../scripts/reviews';
  import { checklist, describeSide } from '../cards/manifest';
  import { catalogProof, roomEntries } from '../nba-catalog';
  import CardInspector from '../ui/CardInspector.svelte';
  import HoloCard from '../experience/HoloCard.svelte';
  import pilot from '../../../scripts/art-pilot.json';
  import evidence from '../../../scripts/art-references.json';
  const referenceLinks = new Map(Object.entries(evidence));
  const ranks = new Map(pilot.map(({ id }, i) => [id, i]));
  const rank = (key: string) =>
    (ranks.get(key.split('/')[0]) ?? pilot.length) * 2 + Number(key.endsWith('/back'));
  const endpoint = '/__cardlab/reviews';
  let data = $state.raw<AuditRow[]>([]),
    busy = $state(false),
    error = $state(''),
    show = $state(false);
  let group = $state('pilot'),
    search = $state(''),
    filter = $state('all'),
    index = $state(0),
    inspecting = $state(false),
    reviewer = $state(''),
    note = $state('');
  const groups = $derived(Array.from(new Set(data.map((r) => r.group))));
  const pending = $derived(data.filter((r) => !r.decision).length);
  const hits = $derived(
    data.filter(
      (r) =>
        (group === 'all' ||
          (group === 'pilot'
            ? r.pilot
            : group.startsWith('batch-')
              ? r.batch === group.slice(6)
              : r.group === group)) &&
        (filter === 'all' ||
          (filter === 'pending'
            ? !r.decision
            : filter === 'temporary'
              ? r.simulated
              : filter === 'issues'
                ? r.issues.length
                : r.decision?.state === filter)) &&
        (r.name + ' ' + r.key).toLowerCase().includes(search.trim().toLowerCase()),
    ),
  );
  const row = $derived(hits[Math.min(index, hits.length - 1)]);
  const links = $derived(row && referenceLinks.get(row.key.split('/')[0]));
  const remaining = $derived(
    data.filter((r) => r.pilot && r.decision?.state !== 'accepted').length,
  );
  const pilotCount = $derived(data.filter((r) => r.pilot).length);
  const lookup = new Map(Array.from(checklist(), (card) => [card.id, card]));
  const entry = $derived(
    row
      ? row.group === 'gallery-only'
        ? roomEntries([]).find((c) => c.id === row.key.split('/')[0])
        : lookup.get(row.key.split('/')[0])
      : undefined,
  );
  const card = $derived(entry && catalogProof(entry)),
    back = $derived(row?.key.endsWith('/back'));
  async function request(init?: RequestInit) {
    const res = await fetch(endpoint, init);
    const body = await res.json();
    if (!res.ok) throw Error(String(body));
    return body;
  }
  async function load() {
    busy = true;
    error = '';
    try {
      const result: AuditRow[] = await request();
      data = result.sort((a, b) => rank(a.key) - rank(b.key));
      index = 0;
      note = '';
      show = true;
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
    }
  }
  function move(by: number) {
    index = Math.max(0, Math.min(hits.length - 1, hits.indexOf(row) + by));
    note = '';
  }
  async function save(state: 'accepted' | 'fix') {
    const current = row;
    busy = true;
    error = '';
    try {
      const decision = await request({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: current.key,
          hash: current.hash,
          previous: current.decision?.at ?? null,
          state,
          reviewer,
          note,
        }),
      });
      const next = hits[hits.indexOf(current) + 1];
      data = data.map((r) => (r === current ? { ...r, decision } : r));
      index = next ? Math.max(0, hits.indexOf(next)) : Math.max(0, hits.length - 1);
      note = '';
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
    }
  }
</script>

<section class="review panel">
  <button disabled={busy} onclick={load}>{show ? '刷新清单' : '逐面复核 · 载入全量清单'}</button>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if show}
    <button onclick={() => (show = false)}>收起</button>
    <p>
      本机图库 · {data.length} 面 · 待复核 {pending} · 返工 {data.filter(
        (r) => r.decision?.state === 'fix',
      ).length}。临时模拟通过检查后仍然待补原版。复核不包含个人覆盖图。
    </p>
    {#if pilotCount !== pilot.length * 2}
      <p role="alert">样卡清单已变化，请运行 npm run qa:report 并刷新清单。</p>
    {:else}
      <p>
        棚拍校样已确认 {pilotCount - remaining} / {pilotCount} 面 · {remaining
          ? '样卡待确认，批次仅供预检'
          : '样卡已确认，仍须核对光学报告与原件证据'}
      </p>
    {/if}
    <fieldset disabled={busy}>
      <select
        aria-label="复核系列"
        bind:value={group}
        onchange={() => {
          index = 0;
          note = '';
        }}
      >
        <option value="pilot">棚拍校样 · {pilot.length} 版正背面</option><option value="all">
          全部系列
        </option>
        {#each ['A 基础卡', 'B 实拍特卡系列', 'C 待补特卡系列', 'D 异图', 'E 签名'] as label}
          <option value={'batch-' + label[0]}>批次 {label}</option>
        {/each}
        {#each groups as g}<option value={g}>
            {g === 'gallery-only' ? '额外宣传图' : g}
          </option>{/each}
      </select>
      <select
        aria-label="复核状态"
        bind:value={filter}
        onchange={() => {
          index = 0;
          note = '';
        }}
      >
        <option value="all">所有状态</option><option value="pending">待复核</option><option
          value="issues"
        >
          机器标记
        </option><option value="temporary">临时模拟</option><option value="fix">返工</option><option
          value="accepted"
        >
          已检查通过
        </option>
      </select>
      <input
        type="search"
        aria-label="查找版别"
        placeholder="球员、卡号或版别"
        bind:value={search}
        oninput={() => {
          index = 0;
          note = '';
        }}
      />
      {#if card && row}
        <div class="proof">
          <div class="sample">
            {#key row.key}<HoloCard
                {card}
                showBack={back}
                interactive={false}
                reducedMotion
              />{/key}
          </div>
          <div>
            <h3>{row.name} · {back ? '背面' : '正面'} · {describeSide(card, back)}</h3>
            <p>{row.key} · {row.type} · 来源 {row.origin ?? '无同版原图'}</p>
            {#if row.goal}<strong>{row.goal}</strong>{/if}
            {#if links}
              <p class="references">
                版别核对线索 · 仅供查阅，未获素材许可
                {#each links as link}<a href={link.url} target="_blank" rel="noreferrer">
                    {link.label} ↗
                  </a>{/each}
              </p>
            {/if}
            {#if row.press}<p>
                参考图印刷检查 · {row.press === 'pass'
                  ? '通过'
                  : row.press === 'replace'
                    ? '需要换源'
                    : '待复核'}
              </p>{/if}
            <p>{row.issues.join(' · ') || '未发现自动标记'}</p>
            <button onclick={() => (inspecting = true)}>放大检查与翻面</button>
            <p>请核对当前面的人物、版别、裁切、小字、反光和遮罩边缘。</p>
            {#if row.decision}<p>
                {row.decision.state === 'fix' ? '返工' : '已通过'} · {row.decision.reviewer} · {row
                  .decision.note}
              </p>{/if}
            <input aria-label="复核人" placeholder="复核人" maxlength="64" bind:value={reviewer} />
            <input
              aria-label="复核说明"
              maxlength="600"
              placeholder="问题位置及原因"
              bind:value={note}
            />
            <button disabled={!reviewer.trim() || !note.trim()} onclick={() => save('fix')}>
              标记返工
            </button>
            <button disabled={!reviewer.trim()} onclick={() => save('accepted')}>
              本面检查通过
            </button>
          </div>
        </div>
        <button disabled={row === hits[0]} onclick={() => move(-1)}>上一面</button>
        {hits.indexOf(row) + 1} / {hits.length}
        <button disabled={row === hits.at(-1)} onclick={() => move(1)}>下一面</button>
        {#if inspecting}<CardInspector
            {card}
            initialBack={back}
            onclose={() => (inspecting = false)}
          />{/if}
      {:else}<p>没有匹配的卡面</p>{/if}
    </fieldset>
  {/if}
</section>

<style>
  .review {
    margin: 1rem 0;
    overflow-wrap: anywhere;
  }
  fieldset {
    border: 0;
    padding: 0;
    min-width: 0;
  }
  .proof {
    display: grid;
    grid-template-columns: minmax(150px, 260px) 1fr;
    gap: 1rem;
    margin: 1rem 0;
    align-items: center;
  }
  .sample {
    display: grid;
    place-items: center;
    width: 100%;
    aspect-ratio: 5/7;
  }
  .references a {
    display: block;
    color: inherit;
    text-underline-offset: 3px;
  }
  input,
  select,
  button {
    max-width: 100%;
    margin: 3px;
  }
  @media (max-width: 680px) {
    .proof {
      grid-template-columns: 1fr;
    }
    .sample {
      max-width: 200px;
      margin: auto;
    }
  }
</style>
