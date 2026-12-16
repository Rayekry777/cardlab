<script lang="ts">
  import { onDestroy } from 'svelte';
  import {
    targets,
    type Target,
    type Candidate,
    task,
    decodeResult,
    bridge,
    exportJob,
    mergeCandidate,
    conflict,
    complete,
    lastJob,
  } from './tasks';
  import type { Design } from './project';
  let {
    p,
    patch,
    notice,
  }: { p: Design; patch: (v: Partial<Design>) => void; notice: (msg: string) => void } = $props();
  let target = $state<Target>('background'),
    prompt = $state(''),
    token = $state(''),
    allowed = $state(false),
    status = $state(''),
    candidate = $state.raw<Candidate>(),
    changed = $state(false);
  let controller = $state<AbortController>();
  let busy = $state(false);
  onDestroy(() => controller?.abort());
  async function receive(data: Record<string, unknown>) {
    const c = await decodeResult(p, data);
    changed = await conflict(p, c);
    candidate = c;
    status = '已校验 · ' + targets[c.sent.layer] + ' · 工程版本 ' + c.sent.revision;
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
        const r = await bridge('status', token, { jobId: lastJob(p.id) }, ctrl.signal);
        if (r.result) await receive(r.result);
        else
          status = r.paused
            ? '请求已预留，核账前暂停新调用'
            : '本机服务可用 · 剩余请求上限 ' + r.remaining;
        return;
      }
      const job = await task(p, target, prompt, allowed);
      if (mode === 'export') {
        exportJob(job);
        status = '任务已导出，处理后导回此工程';
        return;
      }
      if (!allowed || !token.trim()) throw Error('请先配对并确认图层允许外发');
      status = '正在请求，关闭等待不会撤销已发送的任务';
      await receive(await bridge('jobs', token, job, ctrl.signal));
    } catch (e) {
      status = ctrl.signal.aborted ? '已停止等待，可查询本次结果' : String(e);
    } finally {
      busy = false;
      controller = undefined;
    }
  }
  async function apply() {
    const c = candidate;
    if (!c) return;
    try {
      const now = p;
      if ((await conflict(now, c)) && !confirm('目标层已手动修改。要用候选替换当前层吗？可撤销。'))
        return;
      if (now.version !== p.version || now.id !== p.id) throw Error('工程已变化，请重新核对');
      patch(mergeCandidate(p, c));
      complete(c);
      candidate = undefined;
      status = '已应用，可撤销';
      notice(status);
    } catch (e) {
      status = String(e);
    }
  }
</script>

<details class="assist">
  <summary>AI 辅助制卡 · API / Agent</summary>
  <p>只提交目标图层。新背景从文字生成，不包含人物和收藏记录。</p>
  {#if p.edition}<p>正式版别按参考图修复。没有对应原图时，成品只用于临时模拟。</p>{/if}
  <label>
    目标图层<select bind:value={target} onchange={() => (allowed = false)}>
      {#each Object.entries(targets) as [id, name]}<option value={id}>{name}</option>{/each}
    </select>
  </label>
  <textarea
    maxlength="1200"
    aria-label="制作要求"
    placeholder="描述希望保留的细节与修改区域…"
    bind:value={prompt}></textarea>
  <label class="consent">
    <input type="checkbox" bind:checked={allowed} />我确认素材可交给外部工具处理，且仅使用已有额度
  </label>
  <div class="pair">
    <button disabled={busy || !prompt.trim()} onclick={() => run('export')}>导出 Agent 任务</button>
    <label class="upload">
      导入结果<input
        type="file"
        accept=".clresult"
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
    <input
      aria-label="本机配对码"
      type="password"
      autocomplete="off"
      bind:value={token}
      placeholder="本机配对码"
    />
    <div class="pair">
      <button disabled={busy || !token} onclick={() => run('status')}>查询额度和结果</button><button
        disabled={busy || !token || !allowed || !prompt.trim()}
        onclick={() => run('api')}
      >
        生成候选
      </button>
    </div>
    {#if busy}<button onclick={() => controller?.abort()}>停止等待</button>{/if}
  </details>
  <p role="status">{status}</p>
  {#if candidate}
    {#if changed}<p>当前图层已修改，请核对差异。</p>{/if}
    <div class="pair">
      <div>
        当前{#if p[candidate.sent.layer] || (candidate.sent.layer === 'back' && p.referenceBack)}<img
            alt="当前图层"
            src={p[candidate.sent.layer] ?? p.referenceBack}
          />{/if}
      </div>
      <div>候选<img alt="候选图层" src={candidate.image} /></div>
    </div>
    <div class="pair">
      <button
        onclick={() => {
          candidate = undefined;
          status = '已保留原稿';
        }}
      >
        保留原稿
      </button><button class="primary" onclick={apply}>应用候选</button>
    </div>
  {/if}
</details>

<style>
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
