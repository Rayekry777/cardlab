<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { appState } from '../lib/app-state.svelte';
  import type { CardFaceState, CollectedCard, Opening } from '../lib/domain';
  import PackExperience from '../lib/experience/PackExperience.svelte';
  import { createHobbyOpening, hobbyProduct } from '../lib/hobby';
  import { checklistFace } from '../lib/experience/checklist-face';
  import {
    flipTableCard,
    revealedCollection,
    openTablePack,
    prepareTablePack,
  } from '../lib/storage';
  import CollectionRoom from '../lib/ui/CollectionRoom.svelte';
  import { initialReveal } from '../lib/experience/reveal';
  import TableTools from '../lib/ui/TableTools.svelte';
  import Icon from '../lib/ui/Icon.svelte';

  let opening = $state.raw<Opening | null>(null);
  let initialSpread = $state(false);
  let opened = false;
  let scene = $state(0);
  let cardFaces = $state.raw<CardFaceState[]>([]);
  let arrived = $state(false);
  let complete = $derived(arrived && cardFaces.length > 0 && !cardFaces.includes('unseen'));
  let busy = $state(true);
  let error = $state('');
  let collectionError = $state('');
  let holdings = $state.raw<CollectedCard[]>([]);
  let collectionButton: HTMLButtonElement;
  let packStage: HTMLDivElement;
  let mounted = $state(false);
  let saving = false;
  let pendingTurns = 0;
  let pendingSync = false;
  let wasInRoom = false;
  let revision = 0;
  let holdingRevision = 0;
  let channel: BroadcastChannel | undefined;
  let collectionOpen = $derived(mounted && (page.shallow?.url ?? page.url).hash === '#collection');
  type Catalog = typeof import('../lib/nba-catalog');
  let catalog = $state.raw<Catalog>();
  let loadingCatalog: Promise<Catalog> | undefined;
  const faces = $derived(
    opening ? (catalog?.openingFaces(opening) ?? opening.cards.map(checklistFace)) : [],
  );
  const entries = $derived(collectionOpen && catalog ? catalog.roomEntries(holdings, true) : []);

  function loadCatalog(): Promise<Catalog> {
    if (catalog) return Promise.resolve(catalog);
    return (loadingCatalog ??= import('../lib/nba-catalog')
      .then(async (module) => {
        await module.localEditions().catch(() => {});
        return (catalog = module);
      })
      .finally(() => {
        loadingCatalog = undefined;
      }));
  }

  $effect(() => {
    appState.collectionOpen = collectionOpen;
    if (collectionOpen) void refreshHoldings();
  });

  async function refreshHoldings(): Promise<void> {
    const request = ++holdingRevision;
    try {
      const [current] = await Promise.all([revealedCollection(), loadCatalog()]);
      if (mounted && request === holdingRevision) {
        holdings = current;
        collectionError = '';
      }
    } catch {
      if (mounted && request === holdingRevision) collectionError = '读取本地收藏失败，请重试。';
    }
  }

  async function refreshTable(afterId?: string): Promise<void> {
    const request = ++revision;
    if (!opening || afterId) busy = true;
    try {
      const current = await prepareTablePack(hobbyProduct.id, createHobbyOpening, afterId);
      if (current.opened) await loadCatalog();
      if (!mounted || request !== revision) return;
      if (current.opening.id !== opening?.id || (current.opened && !opened)) {
        opening = current.opening;
        opened = current.opened;
        arrived = current.opened;
        initialSpread = current.opened;
        scene++;
      }
      cardFaces = current.cardFaces;
      error = '';
      if (afterId) channel?.postMessage('table');
    } catch (reason) {
      if (mounted && request === revision)
        error = reason instanceof Error ? reason.message : '卡包读取失败，请重试。';
    } finally {
      if (mounted && request === revision) {
        busy = false;
        if (pendingSync) syncTab();
      }
    }
  }

  async function tearPack(id: string): Promise<void> {
    saving = true;
    revision++;
    error = '';
    try {
      await loadCatalog();
      const faces = await openTablePack(hobbyProduct.id, id, initialReveal);
      if (mounted && opening?.id === id) {
        opened = true;
        cardFaces = faces;
        channel?.postMessage('table');
        if (collectionOpen) void refreshHoldings();
      }
    } catch (reason) {
      if (mounted) error = reason instanceof Error ? reason.message : '开包保存失败，请重新撕开。';
      throw reason;
    } finally {
      saving = false;
      if (pendingSync) syncTab();
    }
  }

  async function turnCard(id: string, index: number): Promise<void> {
    if (id !== opening?.id || !opened || busy) return;
    pendingTurns++;
    revision++;
    try {
      const faces = await flipTableCard(hobbyProduct.id, id, index);
      if (mounted && opening?.id === id) {
        cardFaces = faces;
        error = '';
        channel?.postMessage('table');
      }
    } catch (reason) {
      if (mounted && opening?.id === id)
        error = reason instanceof Error ? reason.message : '翻面进度保存失败，请重试。';
    } finally {
      pendingTurns--;
      if (pendingSync) syncTab();
    }
  }

  async function nextPack(event: MouseEvent): Promise<void> {
    if (!opening || !complete || busy || saving) return;
    const oldId = opening.id;
    await refreshTable(oldId);
    if (event.detail === 0 && opening?.id !== oldId && !collectionOpen) {
      await tick();
      packStage.querySelector<HTMLButtonElement>('.grab-zone')?.focus({ preventScroll: true });
    }
  }

  function syncTab(): void {
    if (!mounted || document.hidden) return;
    if (saving || pendingTurns || busy) {
      pendingSync = true;
      return;
    }
    pendingSync = false;
    void refreshTable();
    if (collectionOpen) void refreshHoldings();
  }

  function showRoom(): void {
    void goto('#collection', { shallow: true, state: { ...page.state, fromPack: true } });
  }

  async function closeRoom(): Promise<void> {
    if ('fromPack' in page.state && page.state.fromPack === true) {
      history.back();
    } else {
      await goto(page.url.pathname + page.url.search, { shallow: true, replace: true });
    }
  }

  $effect(() => {
    if (collectionOpen) {
      wasInRoom = true;
    } else if (wasInRoom) {
      wasInRoom = false;
      void tick().then(() => {
        collectionButton?.focus({ preventScroll: true });
      });
    }
  });

  onMount(() => {
    mounted = true;
    void refreshTable();
    // Let the physical wrapper render before downloading a large local photo catalogue.
    const warmup = window.setTimeout(() => {
      void loadCatalog().catch(() => {});
    }, 900);
    if ('BroadcastChannel' in window) {
      channel = new BroadcastChannel('cardlab-pack-table');
      channel.onmessage = async (e) => {
        if (e.data === 'art' && catalog) {
          await catalog.localEditions();
          catalog = { ...catalog };
        } else syncTab();
      };
    }
    window.addEventListener('focus', syncTab);
    document.addEventListener('visibilitychange', syncTab);
    return () => {
      mounted = false;
      clearTimeout(warmup);
      appState.collectionOpen = false;
      window.removeEventListener('focus', syncTab);
      document.removeEventListener('visibilitychange', syncTab);
      channel?.close();
    };
  });
</script>

<svelte:head>
  <title>{collectionOpen ? 'NBA 收藏室' : '开一包'} · CardLab</title>
  <meta
    name="description"
    content="撕开一包 2025–26 Topps Chrome NBA 球星卡，在收藏室查看全系列卡片与镭射效果。"
  />
</svelte:head>

<section
  class="pack-room"
  aria-label="开包台"
  aria-busy={busy}
  hidden={collectionOpen}
  inert={collectionOpen}
>
  <button
    class="collection-entry"
    aria-label="收藏室"
    title="收藏室"
    disabled={!mounted}
    onclick={showRoom}
    bind:this={collectionButton}
  >
    <Icon name="cards" size={18} />
    <span>收藏室</span>
  </button>
  <TableTools />
  <div class="pack-stage" bind:this={packStage}>
    {#if opening}
      {#key scene}
        <PackExperience
          immersive
          openingId={opening.id}
          cards={faces}
          disabled={busy}
          paused={collectionOpen}
          initiallyOpened={initialSpread}
          {cardFaces}
          soundEnabled={appState.sound}
          packTitle={hobbyProduct.name}
          oncomplete={() => {
            arrived = true;
          }}
          onopen={tearPack}
          onturn={turnCard}
        />
      {/key}
    {:else if !error}
      <p class="loading-note" role="status">准备卡包…</p>
    {/if}
  </div>
  {#if complete}
    <div class="next-pack">
      <button disabled={busy} onclick={nextPack}>再开一包</button>
    </div>
  {/if}
  {#if error}
    <div class="save-error" role="alert">
      <span>{error}</span><button disabled={busy} onclick={() => void refreshTable()}>重试</button>
    </div>
  {/if}
</section>

{#if collectionOpen}
  <CollectionRoom
    resolveCard={(c) => (!catalog ? c : { ...c, ...catalog.displayCard(c), team: c.team })}
    {entries}
    loading={!catalog}
    error={collectionError}
    onretry={refreshHoldings}
    onclose={closeRoom}
  />
{/if}

<style>
  .pack-room {
    position: relative;
    width: 100%;
    min-height: 100svh;
    height: 100dvh;
    overflow: hidden;
    isolation: isolate;
    background: #091321;
    color: #edf6ff;
  }
  .pack-stage {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
  }
  .pack-stage :global(.experience) {
    width: 100%;
    height: 100%;
  }
  .collection-entry,
  .next-pack button {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    border: 0;
    border-radius: 22px;
    background: rgb(255 255 255 / 74%);
    color: #242321;
    font-size: 13px;
    font-weight: 500;
    transition:
      background 0.18s,
      transform 0.16s;
  }
  .collection-entry:not(:hover) {
    background: #0c192ae8;
    color: #edf6ff;
    border: 1px solid #a2c7eb52;
  }
  .collection-entry {
    position: absolute;
    z-index: 15;
    top: max(16px, env(safe-area-inset-top));
    left: max(16px, env(safe-area-inset-left));
    gap: 8px;
    padding: 0 15px;
  }
  .collection-entry:hover,
  .next-pack button:hover:not(:disabled) {
    background: #fff;
  }
  .collection-entry:active,
  .next-pack button:active:not(:disabled) {
    transform: scale(0.96);
  }
  .next-pack {
    position: absolute;
    z-index: 11;
    left: 50%;
    bottom: max(5dvh, env(safe-area-inset-bottom));
    transform: translateX(-50%);
  }
  .next-pack button {
    padding: 0 22px;
    font-size: 15px;
    font-weight: 450;
    border-radius: 12px;
    background: white;
    box-shadow:
      0 2px 6px #26231c0c,
      0 8px 24px #26231c10;
  }
  .next-pack button:focus-visible,
  .collection-entry:focus-visible {
    outline: 2px solid #078dff;
    outline-offset: 3px;
  }
  .next-pack button:disabled {
    opacity: 0.5;
  }
  .pack-room:has(:global(.experience.inspecting)) .next-pack {
    display: none;
  }
  .loading-note {
    font-size: 12px;
    color: #b2c7dc;
  }
  .save-error {
    position: fixed;
    z-index: 50;
    top: 75px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 14px;
    max-width: min(450px, calc(100% - 36px));
    padding: 10px 15px;
    border: 1px solid #e1cec1;
    border-radius: 8px;
    background: #fbf5ef;
    color: #795143;
    font-size: 12px;
  }
  .save-error button {
    flex-shrink: 0;
    border: 0;
    background: transparent;
    color: inherit;
    text-decoration: underline;
  }
</style>
