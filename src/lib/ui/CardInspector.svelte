<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { appState, toggleFoil } from '../app-state.svelte';
  import HoloCard from '../experience/HoloCard.svelte';
  import StormReplay from '../experience/StormReplay.svelte';
  import { replayCard, type PrivateReplay } from '../experience/replay';
  import type { ExperienceCard } from '../experience/types';
  import type { CardInstance } from '../card-instances';
  import { loadCardInstances } from '../storage';
  import { hobbyProduct } from '../hobby';
  import Icon from './Icon.svelte';
  import PrintLoupe from './PrintLoupe.svelte';

  let {
    card,
    initialBack = false,
    index = 0,
    total = 1,
    privateReplay,
    privateSelection,
    replayQuiet = false,
    onstep,
    onclose,
  }: {
    card: ExperienceCard & { owned?: number };
    initialBack?: boolean;
    index?: number;
    total?: number;
    privateReplay?: PrivateReplay;
    privateSelection?: {
      options: { key: string; label: string }[];
      key: string;
      select: (key: string) => void;
    };
    replayQuiet?: boolean;
    onstep?: (offset: number) => void;
    onclose: () => void;
  } = $props();
  let dialog: HTMLDialogElement;
  let back = $state(untrack(() => initialBack));
  let copies = $state.raw<CardInstance[]>([]);
  let copyId = $state('');
  let lookupFailed = $state(false);
  let zoomed = $state(false);
  let compareBefore = $state(false);
  let zoomTrigger = $state<HTMLAnchorElement>();
  let copy = $derived(card.instance ?? copies.find((item) => item.id === copyId) ?? copies[0]);
  const replay = $derived(replayCard(card, copy, privateReplay));
  let playing = $state.raw<ExperienceCard>();
  let replayTrigger = $state<HTMLButtonElement>();
  let art = $derived(back ? card.backArt : card.frontArt);
  let repairSource = $derived(art?.treatment === 'ai-restored' ? art.scanUrl : undefined);
  let before = $derived(compareBefore && !!repairSource);
  let displayedCard = $derived(
    !before
      ? card
      : back
        ? {
            ...card,
            backUrl: repairSource,
            backPrintUrl: undefined,
            backTileUrl: undefined,
            backArt: undefined,
            backThumbnailUrl: undefined,
            backPreviewUrl: undefined,
          }
        : {
            ...card,
            frontUrl: repairSource,
            frontPrintUrl: undefined,
            galleryTileUrl: undefined,
            frontArt: undefined,
            thumbnailUrl: undefined,
            galleryPreviewUrl: undefined,
          },
  );
  let original = $derived(back ? displayedCard.backUrl : displayedCard.frontUrl);
  let print = $derived(back ? displayedCard.backPrintUrl : displayedCard.frontPrintUrl);
  let raw = $state(false);
  let master = $derived(before ? undefined : back ? card.backMasterUrl : card.masterUrl);
  let source = $derived(art?.sourceUrl);

  onMount(() => {
    dialog.showModal();
    dialog.focus({ preventScroll: true });
    return () => dialog.close();
  });
  $effect(() => {
    const id = card.id;
    let cancelled = false;
    copies = [];
    copyId = '';
    lookupFailed = false;
    if (!card.instance && card.owned) {
      loadCardInstances(hobbyProduct.id, id, 'real', true)
        .then((items) => {
          if (!cancelled) copies = items;
        })
        .catch(() => {
          if (!cancelled) lookupFailed = true;
        });
    }
    return () => {
      cancelled = true;
    };
  });

  function shortcut(event: KeyboardEvent) {
    if (event.target instanceof HTMLSelectElement || event.ctrlKey || event.metaKey || event.altKey)
      return;
    if (event.key.toLowerCase() === 'f' && !event.repeat) {
      event.preventDefault();
      turn();
    } else if (onstep && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      const step = event.key === 'ArrowLeft' ? -1 : 1;
      if (index + step >= 0 && index + step < total) onstep(step);
    }
  }
  function turn() {
    compareBefore = false;
    back = !back;
  }

  async function closeLoupe() {
    zoomed = false;
    await tick();
    zoomTrigger?.focus({ preventScroll: true });
  }

  async function closeReplay() {
    playing = undefined;
    await tick();
    replayTrigger?.focus({ preventScroll: true });
  }
</script>

<dialog
  class="detail"
  bind:this={dialog}
  aria-label="卡片检视"
  onkeydown={shortcut}
  oncancel={(event) => {
    event.preventDefault();
    onclose();
  }}
  onclick={(event) => {
    if (event.target === dialog) onclose();
  }}
>
  <div class="detail-inner">
    <button class="close-detail" aria-label="关闭检视" onclick={onclose}>
      <Icon name="close" size={19} />
    </button>
    <div class="view-panel">
      <div class="sample">
        <HoloCard
          card={displayedCard}
          foilEnabled={appState.foil && !before}
          showBack={back}
          activationLabel={`${card.name}，${back ? (card.backSimulated ? '临时模拟卡背' : card.backUrl ? '实物卡背' : '不透明卡套') : '正面'}，点击翻面`}
          onactivate={turn}
        />
      </div>
      <div class="inspect-actions">
        <span class="side">
          {before
            ? '修复前'
            : back
              ? card.backUrl
                ? '卡背'
                : '卡套'
              : card.frontUrl
                ? '正面'
                : '资料卡'}
        </span>
        {#if back || card.frontUrl}
          <button
            class="light"
            aria-label="动态反光"
            aria-pressed={appState.foil}
            title={appState.foil ? '关闭动态反光' : '打开动态反光'}
            onclick={toggleFoil}
          >
            <Icon name="spark" size={14} />反光
          </button>
        {/if}
        <button class="flip" aria-keyshortcuts="F" onclick={turn}>
          <Icon name="rotate" size={15} />{back
            ? '查看正面'
            : card.backUrl
              ? '查看卡背'
              : '查看卡套'}
        </button>
        {#if original}<a
            bind:this={zoomTrigger}
            href={original}
            target="_blank"
            rel="noreferrer"
            onclick={(event) => {
              if (
                event.ctrlKey ||
                event.metaKey ||
                event.altKey ||
                event.shiftKey ||
                event.button !== 0
              )
                return;
              event.preventDefault();
              raw = false;
              zoomed = true;
            }}
          >
            <Icon name="search" size={14} />放大{back ? '卡背' : '正面'}
          </a>{/if}
      </div>
    </div>
    <section class="details">
      {#if back && card.backSimulated}<strong>临时模拟 · 背面待核实</strong>
      {:else if !back && card.imageKind === 'product-promotion'}<strong>
          宣传图 · 实物工艺待核实
        </strong>
      {:else if !back && card.derivedVisual}<strong>
          临时模拟 · {card.imageKind === 'template'
            ? '系列模板'
            : card.imageKind === 'record'
              ? '待补图'
              : '共享母版'}
        </strong>{/if}
      {#if card.stamp}<b>模拟印号 {card.stamp}</b>{/if}
      <div class="series-line">
        <p class="series">
          {privateReplay === 'trial'
            ? '试开 · 不入藏'
            : privateReplay
              ? '私人收藏'
              : card.id.startsWith('base:')
                ? '基础卡'
                : '平行与特卡'} · #{card.number}
        </p>
        {#if replay}
          <button
            class="replay"
            type="button"
            bind:this={replayTrigger}
            onclick={() => (playing = replay)}
          >
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14">
              <path fill="currentColor" d="M3 1.7 12 7 3 12.3z" />
            </svg>
            重看特写
          </button>
        {/if}
      </div>
      <h2>{card.name}</h2>
      <p>{card.team}</p>
      <dl>
        <div>
          <dt>版别</dt>
          <dd>{card.subtitle}</dd>
        </div>
        {#if card.owned !== undefined}<div>
            <dt>收藏数量</dt>
            <dd>{card.owned} 张</dd>
          </div>{/if}
        {#if privateSelection}
          <div>
            <dt>发行记录</dt>
            <dd class="serial">
              {#if privateSelection.options.length > 1}
                <select
                  aria-label="选择持有的藏品"
                  value={privateSelection.key}
                  onchange={(event) => privateSelection?.select(event.currentTarget.value)}
                >
                  {#each privateSelection.options as item (item.key)}
                    <option value={item.key}>{item.label}</option>
                  {/each}
                </select>
              {:else}
                {privateSelection.options[0]?.label}
              {/if}
            </dd>
          </div>
        {/if}
        {#if copy}
          <div>
            <dt>本地藏品号</dt>
            <dd class="serial">
              {#if copies.length > 1}
                <select
                  aria-label="选择持有的藏品"
                  value={copy.id}
                  onchange={(event) => (copyId = event.currentTarget.value)}
                >
                  {#each copies as item (item.id)}
                    <option value={item.id}>{item.collectionNumber}</option>
                  {/each}
                </select>
              {:else}{copy.collectionNumber}{/if}
            </dd>
          </div>
          {#if copy.serial}<div>
              <dt>
                <a
                  class="print-source"
                  href={copy.serial.sourceUrl}
                  title="查看该版印量依据"
                  aria-label="模拟印号，查看该版印量依据"
                  target="_blank"
                  rel="noreferrer"
                >
                  模拟印号 ↗
                </a>
              </dt>
              <dd class="print-number">{copy.serial.label}</dd>
            </div>{/if}
        {:else if lookupFailed}<div>
            <dt>藏品号</dt>
            <dd>读取失败，重新打开可重试</dd>
          </div>{/if}
        {#if !card.backUrl}<div>
            <dt>卡背</dt>
            <dd>实物背图待补</dd>
          </div>{/if}
        {#if !back && !card.frontUrl}<div>
            <dt>卡面</dt>
            <dd>暂无实卡图</dd>
          </div>{/if}
        {#if source || art}<div>
            <dt>{back ? '卡背出处' : '卡面出处'}</dt>
            <dd>
              {#if source}<a href={source} target="_blank" rel="noreferrer">
                  {back
                    ? '实物卡背'
                    : card.imageKind === 'product-promotion'
                      ? 'Topps 宣传图'
                      : '实物卡面'} ↗
                </a>{:else}{art?.source}{/if}
            </dd>
          </div>{/if}
        {#if art?.treatment === 'ai-restored'}<div>
            <dt>AI 修复</dt>
            <dd class="repair-tools">
              {#if repairSource}
                <button aria-pressed={before} onclick={() => (compareBefore = !compareBefore)}>
                  {before ? '查看修复图' : '对照修复前'}
                </button>
              {/if}
              <a href={art.originalUrl} target="_blank" rel="noreferrer">原始实拍 ↗</a>
            </dd>
          </div>{/if}
      </dl>
    </section>
    {#if onstep}
      <nav class="detail-nav" aria-label="浏览卡片">
        <button aria-label="检视上一张" disabled={index === 0} onclick={() => onstep?.(-1)}>
          ←
        </button>
        <span>{index + 1} / {total}</span>
        <button aria-label="检视下一张" disabled={index + 1 >= total} onclick={() => onstep?.(1)}>
          →
        </button>
      </nav>
    {/if}
  </div>
</dialog>

{#if playing && playing === replay}
  <StormReplay card={playing} quiet={replayQuiet} onclose={closeReplay} />
{/if}

{#if zoomed && original}
  <PrintLoupe
    composite={!before ? card : undefined}
    reverse={back}
    {master}
    src={raw ? original : (print ?? original)}
    preview={raw || !print
      ? back
        ? displayedCard.backThumbnailUrl
        : displayedCard.thumbnailUrl
      : back
        ? displayedCard.backTileUrl
        : displayedCard.galleryTileUrl}
    printWidth={back ? card.backWidth : card.width}
    printHeight={back ? card.backHeight : card.height}
    title={card.name}
    side={back
      ? card.backReferenceOnly
        ? '卡背 · 待换源'
        : '卡背'
      : card.imageKind === 'product-promotion'
        ? '正面 · 宣传参考'
        : card.referenceOnly
          ? '正面 · 待换源'
          : card.photographedGlare
            ? '正面 · 实拍反光'
            : '正面'}
    showRaw={raw}
    ontoggle={print ? () => (raw = !raw) : undefined}
    onclose={closeLoupe}
  />
{/if}

<style>
  .detail {
    width: min(1100px, calc(100vw - 48px));
    max-width: none;
    max-height: calc(100dvh - 32px);
    padding: 0;
    border: none;
    border-radius: 12px;
    margin: auto;
    color: #2a2a26;
    background: #f6f4ef;
    overscroll-behavior: contain;
    box-shadow: 0 24px 100px #12141066;
  }
  .detail::backdrop {
    background: #21231fee;
  }
  @media (prefers-reduced-motion: no-preference) {
    .detail[open] {
      animation: reveal-inspector 0.24s cubic-bezier(0.2, 0.68, 0.27, 1) both;
    }
    @keyframes reveal-inspector {
      from {
        opacity: 0;
        translate: 0 13px;
      }
      to {
        opacity: 1;
        translate: 0 0;
      }
    }
  }
  .detail:focus {
    outline: none;
  }
  .detail-inner {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1.65fr) minmax(285px, 1fr);
    align-items: stretch;
  }
  button {
    color: inherit;
    background: transparent;
    border: 0;
  }
  button:disabled {
    opacity: 0.32;
  }
  .close-detail {
    position: absolute;
    z-index: 2;
    right: 12px;
    top: 12px;
    width: 38px;
    height: 38px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: #e9e7df;
  }
  .close-detail:hover {
    background: #dfdcd2;
  }
  .view-panel {
    min-width: 0;
    grid-row: 1 / 3;
    display: flex;
    flex-direction: column;
    color: #eeeee8;
    background: radial-gradient(ellipse at 45% 32%, #51534f 0%, #383b38 54%, #292c29 100%);
  }
  .sample {
    flex: 1;
    min-width: 0;
    display: grid;
    place-items: center;
    padding: clamp(25px, 4vw, 56px);
    min-height: min(64dvh, 620px);
  }
  .sample :global(.holo-card) {
    width: min(100%, calc(min(58dvh, 570px) * var(--card-aspect)));
  }
  .inspect-actions {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 9px clamp(16px, 2vw, 27px);
    border-top: 1px solid #ffffff1c;
    background: #1d211d40;
  }
  .inspect-actions a,
  .inspect-actions button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 34px;
    padding: 5px 9px;
    color: inherit;
    font-size: 12px;
    text-decoration: none;
    border: 1px solid #ffffff39;
    border-radius: 20px;
  }
  .inspect-actions a:hover,
  .inspect-actions button:hover {
    background: #ffffff15;
  }
  .side {
    flex: 1;
    color: #d6d8d1;
    font-size: 11px;
  }
  .light[aria-pressed='true'] {
    color: #242723;
    background: #e0e4d9;
    border-color: #e0e4d9;
  }
  .light[aria-pressed='true']:hover {
    background: #f1f3ed;
  }
  .repair-tools button {
    border: 1px solid #ccc7bb;
    padding: 4px 9px;
    border-radius: 16px;
    margin: 0 6px 3px 0;
  }
  .repair-tools button[aria-pressed='true'] {
    background: #3a3d35;
    border-color: #3a3d35;
    color: white;
  }
  .details {
    align-self: center;
    min-width: 0;
    padding: 55px clamp(22px, 2.8vw, 40px) 26px;
  }
  .series-line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
  }
  .replay {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 9px 14px 9px 10px;
    font-size: 13px;
    font-weight: 600;
    border-radius: 24px;
    color: #f0f6ff;
    background: #1c334b;
  }
  .replay:hover {
    background: #284865;
  }
  .replay:focus-visible {
    outline: 2px solid #1c334b;
    outline-offset: 3px;
  }
  p,
  dl,
  dd,
  h2 {
    margin: 0;
  }
  .series {
    font: 12px var(--mono);
    color: #6b665a;
  }
  h2 {
    font-size: clamp(30px, 3.3vw, 49px);
    font-weight: 570;
    line-height: 1.01;
    letter-spacing: -0.055em;
    margin: 13px 0 8px;
    overflow-wrap: break-word;
  }
  h2 + p {
    font-size: 14px;
    color: #645f53;
  }
  dl {
    font-size: 13px;
    margin-top: 27px;
  }
  dl div {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    border-top: 1px solid #d7d4c9;
    padding: 10px 0;
  }
  dt {
    flex-shrink: 0;
    color: #625e53;
  }
  dd {
    text-align: right;
    overflow-wrap: anywhere;
    min-width: 0;
  }
  dd a,
  .print-source {
    text-underline-offset: 3px;
  }
  .serial,
  .print-number,
  .detail-nav span {
    font-family: var(--mono);
    font-variant-numeric: tabular-nums;
  }
  .serial {
    font-size: 11px;
  }
  .serial select {
    max-width: 100%;
    color: inherit;
    font: inherit;
  }
  .print-number {
    color: #6e5127;
    font-size: 16px;
  }
  .detail-nav {
    align-self: end;
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 0 clamp(22px, 2.8vw, 40px);
    padding: 12px 0;
    border-top: 1px solid #d7d4c9;
  }
  .detail-nav span {
    font-size: 12px;
    color: #646055;
  }
  .detail-nav button {
    min-width: 38px;
    min-height: 36px;
    border-radius: 19px;
    font-size: 18px;
  }
  .detail-nav button:hover:enabled {
    background: #e9e7de;
  }
  @media (max-width: 680px) {
    .detail {
      width: min(100vw, 500px);
      max-height: 100dvh;
      border-radius: 0;
    }
    .detail-inner {
      grid-template-columns: minmax(0, 1fr);
    }
    .view-panel {
      grid-row: auto;
    }
    .sample {
      padding: 32px 20px 21px;
      min-height: min(51dvh, 465px);
    }
    .sample :global(.holo-card) {
      width: min(100%, calc(min(44dvh, 395px) * var(--card-aspect)));
    }
    .inspect-actions {
      padding: 6px 16px;
    }
    .close-detail {
      color: white;
      background: #282b28cf;
      right: 8px;
      top: 8px;
    }
    .close-detail:hover {
      background: #343734;
    }
    .details {
      padding: 18px 21px 12px;
    }
    h2 {
      margin: 6px 0;
      font-size: 31px;
    }
    h2 + p {
      font-size: 12px;
    }
    dl {
      margin-top: 15px;
      font-size: 12px;
    }
    dl div {
      padding: 7px 0;
    }
    .detail-nav {
      padding: 5px 0;
      margin-inline: 21px;
    }
  }
</style>
