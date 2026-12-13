<script lang="ts">
  import PackExperience from '../experience/PackExperience.svelte';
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
    record.pulls.slice(start, start + 4).map((s) => {
      const d = pool.find((p) => p.id === s.id)!;
      return {
        ...renderDesign(d),
        tier: s.tier,
        stamp: s.run ? s.serial + '/' + s.run : undefined,
      };
    }),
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
    {batch.rules.name}　/　{trial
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
    border: 0;
    background: white;
    padding: 13px 18px;
    border-radius: 15px;
    font-size: 13px;
    color: #232629;
  }
  .back {
    left: 14px;
    top: 16px;
  }
  .next,
  .status {
    left: 50%;
    transform: translateX(-50%);
    white-space: nowrap;
  }
  .status {
    top: 18px;
    background: transparent;
  }
  .next {
    bottom: 3vh;
  }
  @media (max-width: 740px) {
    .status {
      top: 59px;
      font-size: 11px;
      max-width: 98%;
      overflow: hidden;
    }
  }
</style>
