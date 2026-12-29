<script lang="ts">
  import { onMount, tick } from 'svelte';
  import Designer from '../../lib/studio/Designer.svelte';
  import RuleEditor from '../../lib/studio/RuleEditor.svelte';
  import PrivateTable from '../../lib/studio/PrivateTable.svelte';
  import { newDesign, renderDesign, type Design } from '../../lib/studio/project';
  import { requireCurrent, type Candidate } from '../../lib/studio/tasks';
  import {
    empty,
    readLocal,
    save,
    rememberRules,
    recoverRules,
    forgetPendingRules,
    previewImport,
    exportFile,
    type Workspace,
    type Snapshot,
  } from '../../lib/studio/store';
  import { total, type Batch, type EventRecord } from '../../lib/issuance/engine';
  import HoloCard from '../../lib/experience/HoloCard.svelte';
  import CardInspector from '../../lib/ui/CardInspector.svelte';
  import { issuedCard, privateCopies } from '../../lib/experience/replay';
  import { levels } from '../../lib/experience/reveal';
  const admin = import.meta.env.DEV || import.meta.env.MODE === 'admin';
  const tabs = ['制卡', '卡包规则', '私人收藏', '文件与备份', ...(admin ? ['管理后台'] : [])];
  let tab = $state(0),
    selected = $state(''),
    message = $state(''),
    ready = $state(false),
    error = $state(''),
    updating = $state(false);
  let data = $state.raw<Workspace>(empty());
  let game = $state.raw<{ batch: Batch; pool: Design[]; trial: boolean; event?: EventRecord }>();
  let inspection = $state<string>();
  let selectedPrint = $state('');
  let opener: HTMLElement | undefined;
  let version = 0,
    writing: string | undefined,
    dirty = $state(false),
    timer: ReturnType<typeof setTimeout>,
    toast: ReturnType<typeof setTimeout>,
    queue = Promise.resolve();
  let upload = $state.raw<Awaited<ReturnType<typeof previewImport>>>();
  let page = $state(1);
  let adopting = $state(false);
  const owned = $derived(privateCopies(data.events));
  const collection = $derived(data.published.filter((p) => owned.some((x) => x.id === p.id)));
  const inspected = $derived(inspection && collection.find((design) => design.id === inspection));
  const prints = $derived(inspection ? owned.filter((item) => item.id === inspection) : []);
  const print = $derived(prints.find((item) => item.key === selectedPrint));
  const batches = $derived(new Map(data.batches.map((b) => [b.id, b.rules])));
  const printOptions = $derived(
    prints.map((item) => ({
      key: item.key,
      label: [
        batches.get(item.batch)?.name,
        item.batch.slice(0, 8),
        '第 ' + (item.packIndex + 1) + ' 包',
        '第 ' + (item.slotIndex + 1) + ' 张',
        item.run ? item.serial + '/' + item.run : '',
      ]
        .filter(Boolean)
        .join(' · '),
    })),
  );
  async function closeInspection() {
    inspection = undefined;
    await tick();
    opener?.focus({ preventScroll: true });
    opener = undefined;
  }
  const current = $derived(data.projects.find((p) => p.id === selected) ?? data.projects[0]);
  const waiting = $derived(data.events.filter((e) => e.faces.includes('unseen')));
  function notice(s: string) {
    message = s;
    clearTimeout(toast);
    toast = setTimeout(() => (message = ''), 6000);
  }
  function warn(e: unknown) {
    notice(e instanceof Error ? e.message : '操作未完成，请重试');
  }
  function commit(next: Workspace, accepted?: Candidate) {
    const promise = queue.then(async () => {
      writing = crypto.randomUUID();
      try {
        await save({ version, data: next, writeId: writing }, accepted);
      } finally {
        writing = undefined;
      }
      version++;
      if (next.draft === data.draft) forgetPendingRules();
      else if (data.draft) rememberRules(data.draft, version);
      if (data === next) dirty = false;
      error = '';
    });
    queue = promise.catch((e) => {
      // An unsuccessful adoption never changes the current draft or the pending reply.
      if (accepted) return;
      error = (e as Error).message;
      dirty = true;
    });
    return promise;
  }
  async function flush() {
    clearTimeout(timer);
    await queue;
    while (dirty) await commit(data);
  }
  async function prepareTask(project: Design) {
    await flush();
    if (current !== project || tab !== 0) throw Error('工程已变化，请重新核对');
    // The starter design initially exists only in memory. Bind its identity on disk
    // before a task can outlive the current browser tab.
    if (!version) await commit(data);
    if (current !== project || tab !== 0) throw Error('工程已变化，请重新核对');
  }
  async function adopt(project: Design, next: Design, candidate: Candidate) {
    if (adopting) throw Error('正在采纳候选');
    adopting = true;
    try {
      await requireCurrent(project, candidate.sent);
      await prepareTask(project);
      const updated = {
        ...data,
        projects: data.projects.map((p) => (p.id === project.id ? next : p)),
      };
      await commit(updated, candidate);
      data = updated;
    } finally {
      adopting = false;
    }
  }
  function edit(next: Workspace) {
    if (next.draft !== data.draft) {
      if (!next.draft) forgetPendingRules();
      else {
        const starter = !version && next.projects.length === 1 ? next.projects[0].id : undefined;
        if (!rememberRules(next.draft, version, writing, starter))
          notice('临时存储不可用，请等保存完成后再刷新');
      }
    }
    data = next;
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(() => flush().catch(warn), 420);
  }
  async function refreshEdition(p: Design) {
    try {
      await flush();
      const next = {
        ...data,
        published: data.published.map((old) =>
          old.id === p.id ? { ...p, updated: Date.now() } : old,
        ),
      };
      await commit(next);
      data = next;
      notice('私人收藏和卡包已同步当前卡面');
    } catch (e) {
      warn(e);
    }
  }
  function update(p: Design) {
    edit({ ...data, projects: data.projects.map((x) => (x.id === p.id ? p : x)) });
  }
  function add(ps: Design[]) {
    selected = ps[0].id;
    edit({
      ...data,
      projects: [...ps, ...data.projects],
      draft: data.draft
        ? { ...data.draft, included: [...ps.map((p) => p.id), ...data.draft.included] }
        : undefined,
    });
  }
  function remove(id: string) {
    edit({ ...data, projects: data.projects.filter((p) => p.id !== id) });
  }
  async function init() {
    try {
      const w = await readLocal<Snapshot>('workspace');
      data = w?.data ?? empty();
      version = w?.version ?? 0;
      if (!data.projects.length) {
        const s = newDesign();
        data = {
          ...data,
          projects: [
            { ...s, name: 'Night Shift', caption: 'ROOKIE EDITION', color: '#b394ff', series: 13 },
          ],
        };
      }
      selected = data.projects[0].id;
      const recovered = recoverRules(w, data.projects);
      if (recovered) {
        edit({ ...data, draft: recovered });
        notice('已恢复上次未写完的卡包规则');
      }
      ready = true;
    } catch (e) {
      error = String(e);
    }
  }
  onMount(() => {
    const mode = new URLSearchParams(location.search).get('tab');
    tab = mode === 'files' ? 3 : mode === 'collection' ? 2 : mode === 'admin' && admin ? 4 : 0;
    void init();
    const protect = (e: BeforeUnloadEvent) => {
      if (dirty || adopting) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener('beforeunload', protect);
    return () => {
      window.removeEventListener('beforeunload', protect);
      clearTimeout(toast);
      void flush().catch(warn);
    };
  });
  async function publish(batch: Batch, pool: Design[], trial: boolean) {
    if (trial) {
      game = { batch, pool, trial };
      return;
    }
    await flush();
    const next = {
      ...data,
      batches: [batch, ...data.batches],
      published: [...data.published.filter((d) => !pool.some((p) => p.id === d.id)), ...pool],
    };
    await commit(next);
    data = next;
    tab = 2;
    notice('私人卡包已发行');
  }
  async function commitPack(batch: Batch, event: EventRecord) {
    const next = {
      ...data,
      batches: data.batches.map((b) => (b.id === batch.id ? batch : b)),
      events: [event, ...data.events.filter((e) => e.id !== event.id)],
    };
    await commit(next);
    data = next;
  }
  async function play(batch: Batch) {
    try {
      await flush();
      game = {
        batch,
        pool: data.published,
        trial: false,
        event: waiting.find((e) => e.batch === batch.id),
      };
    } catch (e) {
      warn(e);
    }
  }
  async function openFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';
    upload = undefined;
    updating = true;
    try {
      await flush();
      upload = await previewImport(file, data);
    } catch (e) {
      warn(e);
    } finally {
      updating = false;
    }
  }
  async function restore() {
    if (!upload) return;
    updating = true;
    try {
      await flush();
      await upload.apply(version);
      await init();
      upload = undefined;
      notice('导入完成');
    } catch (e) {
      warn(e);
    } finally {
      updating = false;
    }
  }
  async function leave() {
    try {
      await flush();
      location.assign('/');
    } catch (e) {
      warn(e);
    }
  }
  async function switchTab(i: number) {
    if (updating) return;
    if (i !== tab)
      try {
        await flush();
      } catch (e) {
        warn(e);
        if (i !== 3) return;
      }
    tab = i;
    upload = undefined;
    inspection = undefined;
  }
</script>

<svelte:head><title>创作室 · CardLab</title></svelte:head>
{#if game}
  <PrivateTable {...game} commit={commitPack} {notice} close={() => (game = undefined)} />
{:else}
  <div class="studio" inert={adopting}>
    <header>
      <button class="exit" onclick={leave}>← 开包台</button><strong>CardLab <em>STUDIO</em></strong>
      <nav>
        {#each tabs as label, i}<button class:active={tab === i} onclick={() => switchTab(i)}>
            {label}
          </button>{/each}
      </nav>
      <small class="sync">{error ? '保存失败' : dirty ? '保存中…' : '● 本地模式'}</small>
    </header>
    {#if error}<p class="error" role="alert">{error} · 保留了当前编辑内容，请导出备份。</p>{/if}
    <div class="body">
      {#if !ready}<p>读取本机工程…</p>
      {:else if tab === 0}
        <Designer
          projects={data.projects}
          published={data.published}
          {refreshEdition}
          {prepareTask}
          {adopt}
          bind:selected
          {update}
          {add}
          {remove}
          {notice}
          saveFile={(p) => exportFile('card', data, p).catch(warn)}
        />
      {:else if tab === 1}
        <RuleEditor
          projects={data.projects}
          initial={data.draft}
          saveDraft={(draft) => edit({ ...data, draft })}
          {publish}
          {notice}
        />
      {:else if tab === 2}
        <div class="wrap">
          <div class="row">
            <h1>私人发行</h1>
            <button class="primary" onclick={() => switchTab(1)}>创建卡包 ↗</button>
          </div>
          {#each data.batches as b (b.id)}
            {@const mid = waiting.some((e) => e.batch === b.id)}
            {@const sold = b.rules.finite && b.opened >= total(b.rules)}
            <article class="panel row issue">
              <div class="token" style:background={b.rules.color}>CL</div>
              <div class="info">
                <h2>{b.rules.name}</h2>
                <small>
                  {b.id.slice(0, 8)} · {b.rules.finite
                    ? b.rules.cases + ' 箱 × ' + b.rules.boxes + ' 盒 × ' + b.rules.perBox + ' 包'
                    : '无限模拟'} · 已开 {b.opened} 包 {b.rules.finite
                    ? ' · 剩余 ' + (total(b.rules) - b.opened) + ' 包'
                    : ''}
                </small>
              </div>
              <button onclick={() => exportFile('pack', data, b).catch(warn)}>导出卡包</button>
              <button
                onclick={() => {
                  edit({ ...data, draft: { rules: b.rules, included: b.pool.map((c) => c.id) } });
                  tab = 1;
                }}
              >
                沿用规则
              </button>
              <button class="primary" disabled={sold && !mid} onclick={() => play(b)}>
                {mid ? '继续揭晓' : sold ? '已售罄' : '开一包'}
              </button>
            </article>
          {:else}<p>先到卡包规则选择卡片和抽取方式。试开不会消耗正式库存。</p>{/each}
          <div class="row">
            <h1>我的自制收藏</h1>
            <small>{collection.length} 款　/　{owned.length} 张</small>
          </div>
          <div class="shelf">
            {#each collection.slice(0, page * 16) as p (p.id)}
              {@const items = owned.filter((x) => x.id === p.id)}
              <div class="specimen">
                <HoloCard
                  card={renderDesign(p)}
                  onactivate={(event) => {
                    if (event.currentTarget instanceof HTMLElement) opener = event.currentTarget;
                    selectedPrint = items[0].key;
                    inspection = p.id;
                  }}
                />
                <h3>{p.name} × {items.length}</h3>
                <small>
                  {levels[items[0].tier]}　{items
                    .filter((x) => x.run)
                    .slice(0, 8)
                    .map((x) => x.serial + '/' + x.run)
                    .join('　')}
                </small>
              </div>
            {/each}
          </div>
          {#if collection.length > page * 16}<button onclick={() => page++}>显示更多</button>{/if}
        </div>
      {:else if tab === 3}
        <div class="wrap files">
          <h1>文件与备份</h1>
          <p>数据只保存在当前浏览器。清除站点数据或换设备前，请下载完整备份。</p>
          <section class="panel">
            <h2>制卡工程</h2>
            <p>包含图层、当前模板设置、手工遮罩和材质参数。</p>
            <select aria-label="选择导出工程" bind:value={selected}>
              {#each data.projects as p}<option value={p.id}>{p.name}</option>{/each}
            </select>
            <button onclick={() => exportFile('card', data, current).catch(warn)}>
              导出 .clcard
            </button>
          </section>
          <section class="panel">
            <h2>私人卡包</h2>
            <p>
              从私人收藏按批次导出
              .clpack。包含可见卡面、材质与规则，分层人物会合并遮罩。请确认成品可随包转移。新设备从第一包开始。
            </p>
            <button onclick={() => switchTab(2)}>选择批次</button>
          </section>
          <section class="panel">
            <h2>整机备份</h2>
            <p>含制卡工程、私人库存、两类收藏记录和未翻牌进度。正式图库按本机已安装素材匹配。</p>
            <button class="primary" onclick={() => exportFile('backup', data).catch(warn)}>
              导出完整备份
            </button>
          </section>
          <section class="panel">
            <h2>从文件导入</h2>
            <p>支持 .clcard、.clpack、.clbackup 及收藏 JSON。</p>
            <input
              aria-label="选择存档"
              type="file"
              disabled={updating}
              accept=".clcard,.clpack,.clbackup,.json"
              onchange={(e) => openFile(e.currentTarget)}
            />
            {#if upload}<p>{upload.label}</p>
              <button class="primary" disabled={updating} onclick={restore}>确认导入</button>{/if}
          </section>
          <button
            onclick={async () => {
              if (confirm('清空全部私人发行库存和私人开包历史？制卡工程和 NBA 正式收藏会保留。')) {
                edit({ ...empty(), projects: data.projects });
                await flush().catch(warn);
              }
            }}
          >
            清空私人发行与收藏
          </button>
        </div>
      {:else if admin && tab === 4}
        {#await import('../../lib/studio/Admin.svelte') then adminPanel}
          <adminPanel.default {notice} {add} projects={data.projects} />
        {/await}
      {/if}
    </div>
  </div>
  {#if inspected && print}
    <CardInspector
      card={issuedCard(renderDesign(inspected), print)}
      privateReplay="private"
      replayQuiet={batches.get(print.batch)?.show === 'quiet'}
      privateSelection={{
        options: printOptions,
        key: print.key,
        select: (key) => (selectedPrint = key),
      }}
      onclose={closeInspection}
    />
  {/if}
{/if}
{#if message}<div class="toast" role="status">{message}</div>{/if}

<style>
  .studio {
    height: 100dvh;
    background: #0c111a;
    color: #eef3fc;
    display: flex;
    flex-direction: column;
    font-size: 14px;
  }
  header,
  nav,
  .studio :global(.row) {
    display: flex;
    align-items: center;
    gap: 9px;
    justify-content: space-between;
  }
  header {
    background: #121b27;
    border-bottom: 1px solid #ffffff12;
    min-height: 74px;
    padding: 0 80px 0 22px;
  }
  header strong {
    font-size: 20px;
    letter-spacing: -0.7px;
  }
  em {
    color: #c7f998;
    font: 11px var(--mono);
    letter-spacing: 2px;
    margin-left: 5px;
  }
  nav {
    margin: auto;
    gap: 4px;
  }
  .studio nav button {
    background: transparent;
    color: #a2b0c2;
    padding: 12px 15px;
  }
  .studio nav button.active {
    background: #27374b;
    color: #e2f8ff;
  }
  .sync {
    color: #c7f998;
  }
  .body {
    min-height: 0;
    flex: 1;
    overflow: auto;
  }
  .wrap {
    max-width: 1120px;
    padding: 20px 26px 60px;
    margin: auto;
  }
  .studio :global(.panel) {
    min-width: 0;
    background: #161f2c;
    border: 1px solid #ffffff12;
    padding: 18px;
    border-radius: 16px;
    overflow: auto;
  }
  .studio :global(h2) {
    font-size: 15px;
    letter-spacing: 0.5px;
    margin: 0;
  }
  .studio :global(p) {
    color: #a5b6c9;
    font-size: 13px;
    line-height: 1.75;
  }
  .studio :global(small) {
    color: #9eafc3;
    font-size: 11px;
    line-height: 1.6;
  }
  .studio :global(button:not(.holo-card)),
  .studio :global(.upload) {
    padding: 9px 12px;
    border-radius: 9px;
    color: #dbe5f2;
    font-size: 13px;
    border: 0;
    background: #263345;
    cursor: pointer;
  }
  .studio :global(button:not(.holo-card):hover),
  .studio :global(.upload:hover) {
    background: #35465a;
  }
  .studio :global(button.primary),
  .studio :global(.upload.primary) {
    background: #cbf799;
    color: #182619;
    font-weight: 650;
  }
  .studio :global(button.primary:hover),
  .studio :global(.upload.primary:hover) {
    background: #e1ffbf;
  }
  .studio nav button.active {
    color: #d5f9aa;
    background: #354759;
    box-shadow: inset 0 -2px #c5f995;
  }
  .studio :global(button:disabled) {
    opacity: 0.45;
  }
  .studio :global(.wide) {
    width: 100%;
    margin-top: 12px;
  }
  .studio :global(.pair) {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 9px;
    align-items: center;
    margin: 9px 0;
  }
  .studio :global(label) {
    display: block;
    font-size: 12px;
    color: #becbdd;
    margin: 10px 0;
  }
  .studio :global(.pair label) {
    margin: 0;
  }
  .studio :global(.upload) {
    display: block;
    text-align: center;
    cursor: pointer;
  }
  .studio :global(input[hidden]) {
    display: none !important;
  }
  .studio :global(.option) {
    display: flex;
  }
  .studio :global(input:not([type='checkbox'], [type='range'], [hidden])),
  .studio :global(select) {
    display: block;
    width: 100%;
    min-width: 0;
    margin: 6px 0 0;
    border: 1px solid #384459;
    border-radius: 8px;
    background: #101824;
    color: #ecf1ff;
    min-height: 35px;
    font: 13px inherit;
    padding: 5px 8px;
  }
  .studio :global(input) {
    accent-color: #c2f695;
  }
  .studio :global(label.range) {
    display: grid;
    align-items: center;
    grid-template-columns: 55px minmax(0, 1fr) 25px;
    gap: 7px;
  }
  .studio :global(input[type='range']) {
    width: 100%;
  }
  .studio :global(summary) {
    cursor: pointer;
    color: #eff5ff;
    font-weight: 600;
    font-size: 13px;
    padding: 14px 0;
  }
  .studio :global(details) {
    border-top: 1px solid #ffffff15;
    margin-top: 15px;
  }
  .studio :global([role='alert']),
  .error {
    color: #ffb498;
  }
  .toast {
    position: fixed;
    bottom: 28px;
    left: 50%;
    transform: translateX(-50%);
    background: #effade;
    color: #161f2d;
    box-shadow: 0 8px 60px #0004;
    max-width: 90vw;
    border-radius: 12px;
    padding: 14px 20px;
    z-index: 180;
  }
  .files {
    max-width: 710px;
  }
  .files section,
  .issue {
    margin-bottom: 12px;
  }
  .files button {
    margin-top: 12px;
  }
  .token {
    width: 43px;
    height: 60px;
    display: grid;
    place-items: center;
    border-radius: 6px;
    letter-spacing: -2px;
    font-size: 24px;
    font-weight: 900;
  }
  .info {
    flex: 1;
    overflow-wrap: anywhere;
  }
  .issue {
    flex-wrap: wrap;
  }
  .shelf {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(155px, 1fr));
    gap: 22px;
  }
  .specimen {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  @media (max-width: 900px) {
    header {
      flex-wrap: wrap;
      min-height: auto;
      padding: 15px 12px 8px;
    }
    nav {
      order: 3;
      width: 100%;
      overflow: auto;
      justify-content: start;
      flex-wrap: nowrap;
    }
    nav button {
      white-space: nowrap;
    }
    .sync {
      margin-right: 52px;
    }
    .studio nav button {
      padding: 9px 10px;
    }
    header strong {
      font-size: 16px;
    }
    .studio :global(.panel) {
      padding: 12px;
    }
    .wrap {
      padding: 12px;
    }
    h1 {
      font-size: 22px;
    }
    .shelf {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
