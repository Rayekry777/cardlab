<script lang="ts">
  import PackExperience from '../experience/PackExperience.svelte';
  import { issuedCard } from '../experience/replay';
  import { appState } from '../app-state.svelte';
  import { renderDesign, type Design } from './project';
  import { nextPack, total, type Batch, type EventRecord } from '../issuance/engine';
  import { untrack } from 'svelte';
  let {
    batch,
    pool,
    event,
    trial,
    commit,
    close,
    notice,
  }: {
    batch: Batch;
    pool: Design[];
    event?: EventRecord;
    trial: boolean;
    commit: (b: Batch, e: EventRecord) => Promise<void>;
    close: () => void;
    notice: (msg: string) => void;
  } = $props();
  let active = $state.raw(untrack(() => batch));
  let restoring = $state(untrack(() => !!event));
  let record = $state.raw(untrack(() => event ?? nextPack(batch).record));
  let open = $state(untrack(() => !!event));
  let complete = $state(false),
    saving = $state(false),
    start = $state(
      untrack(() => Math.max(0, Math.floor((event?.faces.indexOf('unseen') ?? 0) / 4) * 4)),
    );
  const visible = $derived(
    record.pulls
      .slice(start, start + 4)
      .map((pull) => issuedCard(renderDesign(pool.find((p) => p.id === pull.id)!), pull)),
  );
  async function persist(b: Batch, e: EventRecord) {
    saving = true;
    try {
      if (!trial) await commit(b, e);
      active = b;
      record = e;
    } catch (err) {
      notice((err as Error).message);
      throw err;
    } finally {
      saving = false;
    }
  }
  async function buy() {
    if (open || saving) return;
    const next = nextPack(active);
    await persist(next.batch, next.record);
    open = true;
  }
  async function turn(id: string, i: number) {
    if (saving || !open) return;
    const faces = [...record.faces];
    const n = start + i;
    faces[n] = faces[n] === 'front' ? 'back' : 'front';
    try {
      await persist(active, { ...record, faces });
    } catch {
      /* surfaced above */
    }
  }
  function advance() {
    complete = false;
    if (start + 4 < record.pulls.length) {
      start += 4;
      restoring = true;
    } else {
      record = nextPack(active).record;
      open = false;
      start = 0;
      restoring = false;
    }
  }
</script>

<div class="private">
  <button class="back" disabled={saving} onclick={close}>
    ← {trial ? '结束试开' : '返回私人收藏'}
  </button>
  <div class="status">
    <span>{batch.rules.name}</span>{trial
      ? '试开 · 不入藏'
      : batch.rules.finite
        ? '第 ' + (record.index + 1) + ' / ' + total(batch.rules) + ' 包'
        : '第 ' + (record.index + 1) + ' 包'}
    {#if record.pulls.length > 4}　{start + 1}–{start + visible.length} / {record.pulls.length} 张{/if}
  </div>
  {#key record.id + '/' + start}
    <PackExperience
      cards={visible}
      openingId={record.id}
      slotOffset={start}
      privateReplay={trial ? 'trial' : 'private'}
      packTitle={batch.rules.name}
      immersive
      wrapper={{ color: batch.rules.color, cover: batch.rules.cover }}
      revealStyle={batch.rules.show}
      soundEnabled={appState.sound}
      initiallyOpened={restoring}
      disabled={saving}
      cardFaces={record.faces.slice(start, start + 4)}
      onopen={buy}
      onturn={turn}
      oncomplete={() => (complete = true)}
    />
  {/key}
  {#if complete && open}
    {#if start + 4 < record.pulls.length}<button class="next" onclick={advance}>下一组</button>
    {:else if trial || (active.rules.finite && active.opened >= total(active.rules))}<button
        class="next"
        onclick={close}
      >
        {trial ? '返回编辑' : '本批售罄 · 返回'}
      </button>
    {:else}<button class="next" disabled={saving} onclick={advance}>再开一包</button>{/if}
  {/if}
</div>

<style>
  .private {
    height: 100dvh;
    position: relative;
    background: #091321;
    color: #eef6ff;
  }
  .private :global(.experience) {
    width: 100%;
    height: 100%;
  }
  .back,
  .next,
  .status {
    position: absolute;
    z-index: 13;
    border: 1px solid #a2c7eb52;
    background: #0c192ae8;
    color: #edf6ff;
    padding: 11px 17px;
    border-radius: 24px;
    font-size: 13px;
    font-weight: 550;
    line-height: 20px;
    box-shadow: 0 4px 20px #0003;
  }
  .back {
    left: max(14px, env(safe-area-inset-left));
    top: max(16px, env(safe-area-inset-top));
  }
  .next,
  .status {
    left: 50%;
    transform: translateX(-50%);
    white-space: nowrap;
  }
  .status {
    top: max(16px, env(safe-area-inset-top));
    display: flex;
    align-items: center;
    max-width: calc(100% - 370px);
    pointer-events: none;
    font-variant-numeric: tabular-nums;
  }
  .status span {
    overflow: hidden;
    text-overflow: ellipsis;
    color: #c2d5ed;
    margin-right: 12px;
    padding-right: 12px;
    border-right: 1px solid #a2c7eb52;
  }
  .next {
    bottom: max(3dvh, env(safe-area-inset-bottom));
    background: #e2efff;
    color: #11243a;
    padding-inline: 25px;
    font-weight: 650;
  }
  .private button:not(:disabled):hover {
    border-color: #d6ebff;
    box-shadow: 0 0 22px #84bfff40;
  }
  .private button:focus-visible {
    outline: 2px solid #fff;
    outline-offset: 4px;
  }
  @media (max-width: 740px) {
    .status {
      top: max(16px, env(safe-area-inset-top));
      right: calc(54px + max(16px, env(safe-area-inset-right)));
      left: auto;
      transform: none;
      font-size: 11px;
      max-width: calc(100% - 210px);
      padding-inline: 12px;
    }
    .status span {
      display: none;
    }
    .back {
      font-size: 12px;
      padding-inline: 12px;
    }
  }
</style>
