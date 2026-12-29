<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    targets,
    type Target,
    type Candidate,
    task,
    decodeResult,
    bridge,
    exportJob,
    mergeCandidate,
    inputOf,
    requireCurrent,
  } from './tasks';
  import { readTask, lastJob, lastApiJob, stageTask } from './store';
  import type { Design, EditRegion } from './project';
  let {
    p,
    applyCandidate,
    prepareTask,
    notice,
  }: {
    p: Design;
    applyCandidate: (v: Partial<Design>, candidate: Candidate) => Promise<void>;
    prepareTask: (project: Design) => Promise<void>;
    notice: (msg: string) => void;
  } = $props();
  let target = $state<Target>('background'),
    prompt = $state(''),
    token = $state(''),
    allowed = $state(false),
    status = $state(''),
    candidate = $state.raw<Candidate>(),
    repair = $state(false),
    region = $state<EditRegion>([40, 40, 60, 60]);
  const source = $derived(inputOf(p, target));
  const face = $derived(target === 'source' || target === 'back');
  const restricted = $derived(face && !!source && (repair || !!p.edition));
  const stale = $derived(!!candidate && p.version !== candidate.sent.revision);
  let controller = $state<AbortController>();
  let busy = $state(false);
  let mounted = true;
  let confirmedMissing = '';
  let review = $state<HTMLDialogElement>();
  let compare = $state(2);
  let zoom = $state(0);
  const images = $derived(
    candidate
      ? [
          inputOf(p, candidate.sent.layer),
          candidate.original,
          candidate.image,
          candidate.difference,
        ]
      : [],
  );
  $effect(() => {
    // Consent never carries across edits, different prompts, or different scopes.
    void p.version;
    void target;
    void prompt;
    void repair;
    void region.join();
    void token;
    confirmedMissing = '';
    allowed = false;
  });
  onMount(() => {
    void restore().catch((e) => (status = String(e)));
  });
  onDestroy(() => {
    mounted = false;
  });
  onDestroy(() => controller?.abort());
  async function restore() {
    const id = await lastJob(p.id);
    const record = id ? await readTask(id) : undefined;
    if (!record?.candidate || !mounted || busy || candidate) return;
    candidate = record.candidate;
    status = '已恢复上次待核对的候选';
    await requireCurrent(p, candidate.sent);
  }
  async function receive(data: Record<string, unknown>) {
    const c = await decodeResult(p, data);
    candidate = c;
    status = '已保存候选 · ' + targets[c.sent.layer] + ' · 工程版本 ' + c.sent.revision;
  }
  async function run(mode: 'status' | 'export' | 'api' | 'result', f?: File) {
    if (busy) return;
    busy = true;
    const ctrl = new AbortController();
    controller = ctrl;
    try {
      if (mode === 'result') {
        if (!f || f.size > 35_000_000) throw Error('请选择有效的 .clresult 文件');
        await receive(JSON.parse(await f.text()));
        return;
      }
      if (mode === 'status') {
        const jobId = await lastApiJob(p.id);
        const r = await bridge('status', token, { jobId }, ctrl.signal);
        if (r.result) await receive(r.result);
        else if (
          jobId &&
          r.state === 'new' &&
          !r.paused &&
          r.remaining > 0 &&
          (await readTask(jobId))?.state === 'sent'
        ) {
          confirmedMissing = jobId;
          status =
            '本机额度账本尚未收到此任务。核对服务和额度后可手动重试，剩余请求上限 ' + r.remaining;
        } else
          status = r.paused
            ? '请求已预留，核账前暂停新调用'
            : '本机服务可用 · 剩余请求上限 ' + r.remaining;
        return;
      }
      if (candidate) throw Error('请先处理当前候选');
      const project = p;
      await prepareTask(project);
      if (mode === 'api') {
        if (!allowed || !token.trim() || p.edition) throw Error('请先配对并确认图层允许外发');
        const available = await bridge('status', token, {}, ctrl.signal);
        if (available.paused || !(available.remaining > 0))
          throw Error('没有可用的已确认额度，或有待核账请求');
      }
      if (!mounted || project !== p || ctrl.signal.aborted) throw Error('工程状态已变化');
      const job = await task(
        project,
        target,
        prompt,
        mode === 'api' ? 'api' : 'local',
        allowed,
        restricted ? [...region] : null,
        confirmedMissing,
      );
      if (!mounted || project !== p || ctrl.signal.aborted) throw Error('工程状态已变化');
      if (mode === 'export') {
        exportJob(job);
        status = '已导出本机任务，未授予外发许可。处理后导回此工程';
        return;
      }
      if (!allowed) throw Error('授权已变化，请重新确认');
      allowed = false;
      confirmedMissing = '';
      status = '正在请求，关闭等待不会撤销已发送的任务';
      await receive(await bridge('jobs', token, job, ctrl.signal));
    } catch (e) {
      status = ctrl.signal.aborted
        ? '已停止等待，可查询本次结果'
        : e instanceof TypeError
          ? '连接中断，请查询已有结果，不要重复提交'
          : String(e);
    } finally {
      busy = false;
      controller = undefined;
    }
  }
  async function apply(decline = false) {
    const c = candidate;
    if (!c || busy) return;
    busy = true;
    try {
      if (decline) await stageTask(c.sent, c, true);
      else await applyCandidate(mergeCandidate(p, c), c);
      candidate = undefined;
      status = decline ? '已保留原稿' : '已应用，可撤销';
      notice(status);
    } catch (e) {
      status =
        e instanceof DOMException && e.name === 'QuotaExceededError'
          ? '空间不足，候选已保留。请腾出空间后重试'
          : String(e);
    } finally {
      busy = false;
    }
  }
</script>

<details class="assist">
  <summary>AI 辅助制卡 · API / Agent</summary>
  <p>仅包含当前目标层和制作要求。导出的 Agent 任务限本机离线处理。</p>
  {#if p.edition}<p>
      管理工程 · {p.edition}。正背面只允许局部修复，采纳后仍需在管理后台复核。外发须通过素材授权流程。
    </p>{/if}
  <fieldset disabled={busy || !!candidate}>
    <label>
      目标图层<select bind:value={target} onchange={() => (allowed = false)}>
        {#each Object.entries(targets) as [id, name]}<option value={id}>{name}</option>{/each}
      </select>
    </label>
    {#if face && source}
      <label class="consent">
        <input
          type="checkbox"
          checked={!!p.edition || repair}
          disabled={!!p.edition}
          onchange={(e) => (repair = e.currentTarget.checked)}
        />局部精修，锁定选框外的原稿
      </label>
      {#if restricted}
        <p>用原图宽高百分比指定范围。请避开人脸、签名、标志、编号和文字。</p>
        <div class="repair">
          <img src={source} alt="精修范围预览" />
          <span
            style:left={region[0] + '%'}
            style:top={region[1] + '%'}
            style:width={Math.max(0, region[2] - region[0]) + '%'}
            style:height={Math.max(0, region[3] - region[1]) + '%'}
          ></span>
        </div>
        <div class="pair">
          {#each ['左', '上', '右', '下'] as label, i}
            <label>
              {label}边界 %<input type="number" min="0" max="100" step="1" bind:value={region[i]} />
            </label>
          {/each}
        </div>
      {/if}
    {/if}
    <textarea
      maxlength="1200"
      aria-label="制作要求"
      placeholder="描述希望保留的细节与修改区域…"
      bind:value={prompt}></textarea>
  </fieldset>
  <div class="pair">
    <button disabled={busy || !!candidate || !prompt.trim()} onclick={() => run('export')}>
      导出 Agent 任务
    </button>
    <label class="upload">
      导入结果<input
        type="file"
        accept=".clresult"
        disabled={busy || !!candidate}
        hidden
        onchange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (f) void run('result', f);
        }}
      />
    </label>
  </div>
  <details>
    <summary>连接本机 API 服务</summary>
    <p>运行 python -m pipeline.bridge，输入终端显示的临时配对码。服务密钥留在本机。</p>
    <label class="consent">
      <input
        type="checkbox"
        disabled={busy || !!p.edition || !!candidate}
        bind:checked={allowed}
      />我确认本次图层及描述可外发，且服务商已设置不可超额的预付上限
    </label>
    <input
      aria-label="本机配对码"
      type="password"
      autocomplete="off"
      disabled={busy}
      bind:value={token}
      placeholder="本机配对码"
    />
    <div class="pair">
      <button disabled={busy || !!candidate || !token} onclick={() => run('status')}>
        查询额度和结果
      </button><button
        disabled={busy || !!candidate || !!p.edition || !token || !allowed || !prompt.trim()}
        onclick={() => run('api')}
      >
        生成候选
      </button>
    </div>
    {#if busy}<button onclick={() => controller?.abort()}>停止等待</button>{/if}
  </details>
  <p role="status">{status}</p>
  {#if candidate}
    {#if stale}<p role="alert">工程已修改，不能覆盖当前稿。请保留原稿并重新导出。</p>{/if}
    <p>
      原始候选 {candidate.width} × {candidate.height} · {candidate.width > candidate.height
        ? '横版'
        : '竖版'}。校正后 {candidate.frame.width} × {candidate.frame.height} · 未裁边。
    </p>
    {#if candidate.bounds}
      <p>
        仅采纳选框内像素。左上 ({candidate.bounds.x}, {candidate.bounds.y})，范围 {candidate.bounds
          .w} × {candidate.bounds.h}。请核对身份和文字。
      </p>
    {:else if candidate.frame.width !== candidate.width || candidate.frame.height !== candidate.height}
      <p>比例不同，保留完整画面并在边缘补透明留白。</p>
    {/if}
    {#if Math.min(candidate.width, candidate.height) < 1000}<p>低分辨率候选，放大可能模糊。</p>{/if}
    <div class="pair">
      <div>
        当前{#if p[candidate.sent.layer] || (candidate.sent.layer === 'back' && p.referenceBack)}<img
            alt="当前图层"
            src={p[candidate.sent.layer] ?? p.referenceBack}
          />{/if}
      </div>
      <div>原始候选<img alt="原始候选" src={candidate.original} /></div>
      <div>校正效果<img alt="候选图层" src={candidate.image} /></div>
      {#if candidate.difference}<div>
          与原稿差异 ×3<img alt="差异对比" src={candidate.difference} />
        </div>{/if}
    </div>
    <button
      class="wide"
      onclick={() => {
        compare = 2;
        zoom = 0;
        review?.showModal();
      }}
    >
      放大核对细节
    </button>
    <dialog bind:this={review} aria-label="逐层对比">
      <div class="controls">
        {#each ['当前稿', '原始候选', '校正稿', '差异 ×3'] as label, i}
          {#if images[i]}
            <button
              aria-pressed={compare === i}
              class:primary={compare === i}
              onclick={() => (compare = i)}
            >
              {label}
            </button>
          {/if}
        {/each}
        <label>
          缩放<select bind:value={zoom}>
            <option value={0}>适合窗口</option><option value={1}>100%</option><option value={2}>
              200%
            </option>
          </select>
        </label>
        <button onclick={() => review?.close()}>关闭对比</button>
      </div>
      <div class="viewport">
        <img
          src={images[compare]}
          alt="核对细节"
          class:fit={!zoom}
          style:width={zoom
            ? (compare === 1 ? candidate.width : candidate.frame.width) * zoom + 'px'
            : undefined}
        />
      </div>
    </dialog>
    <div class="pair">
      <button disabled={busy} onclick={() => apply(true)}> 保留原稿 </button><button
        class="primary"
        disabled={busy || stale}
        onclick={() => apply()}
      >
        应用候选
      </button>
    </div>
  {/if}
</details>

<style>
  dialog {
    border: 1px solid #ffffff30;
    border-radius: 14px;
    color: inherit;
    background: #101824;
    padding: 12px;
    width: min(94vw, 1400px);
    height: 92dvh;
    box-sizing: border-box;
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
  }
  dialog::backdrop {
    background: #000c;
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-bottom: 8px;
  }
  .controls label {
    margin: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
  }
  .viewport {
    min-height: 0;
    overflow: auto;
    flex: 1;
    background: #060b12;
    overscroll-behavior: contain;
  }
  .viewport img {
    display: block;
    margin: auto;
    max-width: none;
  }
  .viewport img.fit {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .wide {
    width: 100%;
  }
  fieldset {
    border: 0;
    padding: 0;
    margin: 0;
    min-width: 0;
  }
  .repair {
    position: relative;
    overflow: hidden;
  }
  .repair img {
    margin: 0;
  }
  .repair span {
    position: absolute;
    box-shadow: 0 0 0 999px #050b1ba6;
    outline: 2px solid #cff990;
  }
  .assist {
    border: 1px solid #8885;
    border-radius: 12px;
    padding: 12px;
    margin-block: 12px;
    font-size: 13px;
  }
  summary {
    cursor: pointer;
    font-weight: 650;
  }
  p {
    font-size: 12px;
    line-height: 1.55;
    overflow-wrap: anywhere;
  }
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    margin: 9px 0;
  }
  textarea,
  input[type='password'],
  select {
    width: 100%;
    box-sizing: border-box;
    font: inherit;
    border: 1px solid #8886;
    border-radius: 7px;
    padding: 8px;
    margin: 5px 0;
  }
  textarea {
    min-height: 80px;
    resize: vertical;
  }
  .consent {
    display: block;
    line-height: 1.6;
    font-size: 12px;
  }
  button,
  .upload {
    background: #8882;
    border: none;
    border-radius: 8px;
    padding: 9px 3px;
    text-align: center;
    cursor: pointer;
    font: inherit;
    color: inherit;
  }
  .primary {
    color: white;
    background: #206456;
  }
  img {
    display: block;
    width: 100%;
    margin-top: 6px;
  }
</style>
