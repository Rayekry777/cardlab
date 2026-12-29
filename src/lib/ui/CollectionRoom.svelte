<script lang="ts">
  import { onMount, tick } from 'svelte';
  import HoloCard from '../experience/HoloCard.svelte';
  import { appState } from '../app-state.svelte';
  import CardInspector from './CardInspector.svelte';
  import type { CollectionCard } from '../experience/types';
  import { collectionResults, type CollectionView } from './collection';
  import { hobbyProduct, hobbyModelNote, hobbyChecklistUrl, hobbyOddsUrl } from '../hobby';
  import Icon from './Icon.svelte';

  const qualityReports = import.meta.glob<{
    baseFrontScans: number;
    baseBackScans: number;
    baseFrontAtTarget?: number;
    baseBackAtTarget?: number;
    baseFronts: number;
    baseBacks: number;
  }>('../data/nba-local-quality.json', { eager: true, import: 'default' });
  const scanQuality =
    import.meta.env.MODE === 'public'
      ? undefined
      : qualityReports['../data/nba-local-quality.json'];
  let {
    entries,
    resolveCard = (c: CollectionCard) => c,
    loading = false,
    error = '',
    onretry,
    onclose,
  }: {
    resolveCard?: (c: CollectionCard) => CollectionCard;
    entries: CollectionCard[];
    loading?: boolean;
    error?: string;
    onretry?: () => void;
    onclose: () => void;
  } = $props();
  const views: { id: CollectionView; title: string }[] = [
    { id: 'all', title: '全部' },
    { id: 'base', title: '基础卡' },
    { id: 'special', title: '平行与特卡' },
    { id: 'images', title: '有卡图' },
    { id: 'owned', title: '已收藏' },
  ];
  const pageSize = 24;
  let room: HTMLDialogElement;
  let listing: HTMLElement;
  let search = $state('');
  let view = $state<CollectionView>('all');
  let page = $state(1);
  let selected = $state<string | null>(null);
  // One owner for the live surface. Native buttons retain focus and scroll gestures.
  let focus = $state.raw<{ id: string; point: { x: number; y: number } }>();
  let touch:
    { id: string; pointer: number; x: number; y: number; timer: number; held: boolean } | undefined;
  let ignoreTap: { id: string; until: number } | undefined;
  function clearPreview() {
    if (touch) window.clearTimeout(touch.timer);
    touch = undefined;
    focus = undefined;
  }
  function cancelTouch() {
    if (touch?.held) ignoreTap = { id: touch.id, until: performance.now() + 500 };
    clearPreview();
  }
  function preview(event: PointerEvent, id: string) {
    if (selected || !event.isPrimary) return;
    const tile = event.currentTarget as HTMLButtonElement;
    if (event.pointerType === 'touch' && event.type === 'pointermove') {
      if (!touch || touch.id !== id || event.pointerId !== touch.pointer) return;
      if (Math.hypot(touch.x - event.clientX, touch.y - event.clientY) > 9) cancelTouch();
      return;
    }
    const rect = tile.querySelector('.tile-art')!.getBoundingClientRect();
    const axis = (p: number, n: number) => Math.min(1, Math.max(-1, (2 * p) / n - 1));
    const point = {
      x: axis(event.clientX - rect.left, rect.width),
      y: axis(event.clientY - rect.top, rect.height),
    };
    if (event.pointerType !== 'touch') {
      focus = { id, point };
      return;
    }
    if (event.type !== 'pointerdown') return;
    clearPreview();
    ignoreTap = undefined;
    touch = {
      id,
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      held: false,
      timer: window.setTimeout(() => {
        if (touch?.id !== id || selected) return;
        touch.held = true;
        focus = { id, point };
      }, 280),
    };
  }
  function endTouch(event: PointerEvent) {
    if (event.pointerId !== touch?.pointer) return;
    cancelTouch();
  }
  function keyboardPreview(event: FocusEvent, id: string) {
    if ((event.currentTarget as HTMLElement).matches(':focus-visible') && !selected)
      focus = { id, point: { x: -0.34, y: -0.24 } };
  }
  let filtered = $derived(collectionResults(entries, view, search));
  let pages = $derived(Math.max(1, Math.ceil(filtered.length / pageSize)));
  let currentPage = $derived(Math.min(pages, page));
  let visible = $derived(
    filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(resolveCard),
  );
  let showGrid = $derived(visible.some((card) => card.frontUrl || card.backUrl));
  let base = $derived(entries.filter((card) => card.group === 'base'));
  let ownedBase = $derived(base.filter((card) => card.owned > 0).length);
  let picturedBase = $derived(base.filter((card) => card.frontUrl && !card.derivedVisual).length);
  let backedBase = $derived(base.filter((card) => card.backUrl && !card.backSimulated).length);
  let publicFronts = $derived(base.filter((card) => card.frontArt?.publicDisplay).length);
  let publicBacks = $derived(base.filter((card) => card.backArt?.publicDisplay).length);
  let restoredFronts = $derived(
    base.filter((card) => card.frontArt?.treatment === 'ai-restored').length,
  );
  let restoredBacks = $derived(
    base.filter((card) => card.backArt?.treatment === 'ai-restored').length,
  );
  let picturedSpecial = $derived(
    entries.filter((card) => card.group === 'special' && (card.frontArt || card.backArt)).length,
  );
  let currentIndex = $derived(filtered.findIndex((card) => card.id === selected));
  let current = $derived(filtered[currentIndex] ? resolveCard(filtered[currentIndex]) : undefined);
  onMount(() => {
    const opener = document.activeElement;
    room.showModal();
    room.focus({ preventScroll: true });
    return () => {
      clearPreview();
      room.close();
      if (opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
    };
  });

  function openCard(card: CollectionCard, event?: MouseEvent) {
    clearPreview();
    if (event?.detail && ignoreTap?.id === card.id && performance.now() < ignoreTap.until) {
      ignoreTap = undefined;
      return;
    }
    selected = card.id;
  }
  function nextCard(offset: number) {
    const index = currentIndex + offset;
    const next = filtered[index];
    if (next) {
      selected = next.id;
      page = Math.floor(index / pageSize) + 1;
    }
  }
  async function closeCard() {
    const id = selected;
    selected = null;
    await tick();
    if (id) room.querySelector<HTMLButtonElement>(`[data-entry="${CSS.escape(id)}"]`)?.focus();
  }
  async function changePage(value: number) {
    clearPreview();
    page = value;
    await tick();
    listing.focus({ preventScroll: true });
    listing.scrollIntoView({ block: 'start' });
  }
</script>

<dialog
  class="room"
  bind:this={room}
  aria-labelledby="room-title"
  onscroll={cancelTouch}
  oncancel={(event) => {
    event.preventDefault();
    onclose();
  }}
>
  <main>
    <header>
      <div class="heading-copy">
        <h1 id="room-title">收藏室</h1>
        <p class="series">2025–26 Topps Chrome Basketball</p>
      </div>
      <div class="overview">
        <div>
          <span>基础卡收藏进度</span><strong>
            {loading ? '–' : ownedBase}<small> / {hobbyProduct.baseSetCount}</small>
          </strong>
        </div>
        <progress value={ownedBase} max={hobbyProduct.baseSetCount} aria-label="基础卡收藏进度"
        ></progress>
      </div>
      <button class="back-to-pack" onclick={onclose}>
        <Icon name="close" size={16} />返回开包
      </button>
    </header>
    <div class="tools">
      <nav aria-label="收藏分类">
        {#each views as item}
          <button
            class:chosen={view === item.id}
            aria-pressed={view === item.id}
            onclick={() => {
              clearPreview();
              view = item.id;
              page = 1;
            }}
          >
            {item.title}
          </button>
        {/each}
      </nav>
      <label class="search">
        <Icon name="search" size={16} />
        <input
          type="search"
          aria-label="搜索球员、球队或卡号"
          placeholder="搜索球员、球队或卡号"
          bind:value={search}
          oninput={() => {
            clearPreview();
            page = 1;
          }}
        />
      </label>
    </div>
    <section class="results" aria-label="卡片目录" bind:this={listing} tabindex="-1">
      {#if error}
        <p class="load-error" role="alert">{error}<button onclick={onretry}>重试</button></p>
      {:else}
        <p class="count" aria-live="polite">
          {loading ? '正在读取卡目…' : filtered.length + ' 款' + (search ? '匹配卡片' : '卡片')}
        </p>
      {/if}
      {#if showGrid}
        <div class="card-grid">
          {#each visible as card (card.id)}
            {@const point = !selected && focus?.id === card.id ? focus.point : undefined}
            <button
              class="tile"
              data-entry={card.id}
              data-live={point ? 'true' : undefined}
              onpointerenter={(event) => preview(event, card.id)}
              onpointermove={(event) => preview(event, card.id)}
              onpointerdown={(event) => preview(event, card.id)}
              onpointerup={endTouch}
              onpointerleave={() => {
                if (focus?.id === card.id || touch?.id === card.id) cancelTouch();
              }}
              onpointercancel={cancelTouch}
              onfocus={(event) => keyboardPreview(event, card.id)}
              onblur={() => {
                if (focus?.id === card.id) clearPreview();
              }}
              onclick={(event) => openCard(card, event)}
              aria-label={`检视 ${card.name}，${card.number}，${card.subtitle}，已收藏 ${card.owned} 张`}
            >
              <span class="tile-art">
                {#if card.frontUrl || card.backUrl}
                  <HoloCard
                    {card}
                    preview
                    interactive={false}
                    focusPoint={point}
                    showBack={!card.frontUrl}
                    foilEnabled={appState.foil}
                  />
                {:else}<span class="missing">暂无正面图</span>{/if}
                {#if card.derivedVisual || card.imageKind === 'product-promotion' || card.frontArt?.treatment === 'ai-restored'}<small
                    class="sim-tag"
                  >
                    {card.imageKind === 'product-promotion'
                      ? '宣传图'
                      : card.derivedVisual
                        ? '临时模拟'
                        : 'AI 修复'}
                  </small>{/if}
                {#if card.owned > 0}<span class="owned">
                    <Icon name="check" size={12} />{card.owned}
                  </span>{/if}
              </span>
              <span class="caption">
                <strong>{card.name}</strong><span class="tile-meta">#{card.number}</span>
              </span>
              <span class="team">{card.group === 'special' ? card.subtitle : card.team}</span>
            </button>
          {/each}
        </div>
      {:else if visible.length}
        <div class="record-list">
          {#each visible as card (card.id)}
            <button
              class="record"
              data-entry={card.id}
              onclick={() => openCard(card)}
              aria-label={`检视 ${card.name}，${card.number}，${card.subtitle}，已收藏 ${card.owned} 张`}
            >
              <span class="number">#{card.number}</span>
              <span class="record-main">
                <strong>{card.name}</strong><small>{card.team} · {card.subtitle}</small>
              </span>
              <span class="image-status">仅资料</span>
              {#if card.owned > 0}<span class="record-owned">
                  <Icon name="check" size={12} />{card.owned}
                </span>{/if}
              <Icon name="chevron" size={15} />
            </button>
          {/each}
        </div>
      {/if}
      {#if !loading && !filtered.length}
        <p class="empty">
          {search
            ? '没有找到匹配的卡片。'
            : view === 'owned'
              ? '撕开第一包后，收藏的卡片会出现在这里。'
              : '这个分类尚无卡片。'}
        </p>
      {/if}
      {#if pages > 1}
        <div class="pager">
          <button disabled={currentPage === 1} onclick={() => changePage(currentPage - 1)}>
            上一页
          </button>
          <span>{currentPage} / {pages}</span>
          <button disabled={currentPage === pages} onclick={() => changePage(currentPage + 1)}>
            下一页
          </button>
        </div>
      {/if}
    </section>
    <details class="provenance">
      <summary>卡目与开包数据说明</summary>
      <p>
        基础卡实物图 · 正面 {picturedBase} / {base.length}，背面 {backedBase} / {base.length}。
        平行与特卡另有 {picturedSpecial} 款已配图。
      </p>
      <p>{hobbyModelNote}</p>
      {#if scanQuality && scanQuality.baseFronts === picturedBase && scanQuality.baseBacks === backedBase}
        {#if scanQuality.baseFrontAtTarget !== undefined}
          <p>
            裁切后短边达到 750 像素的基础卡有 {scanQuality.baseFrontAtTarget} 张正面、{scanQuality.baseBackAtTarget}
            张背面。
          </p>
        {/if}
        <p>
          达标扫描 · 正面 {scanQuality.baseFrontScans}，背面 {scanQuality.baseBackScans}。逐面核对扫描来源、反光和文字，裁切后短边至少
          750 像素。
        </p>
      {/if}
      <p>
        基础卡 AI 修复 · 正面 {restoredFronts}，背面 {restoredBacks}。可公开展示 · 正面 {publicFronts}，背面
        {publicBacks}。
      </p>
      <p>
        藏品号对应一次开包中的一个卡位。限量版按该版实物印量独立模拟印号，不同包可能抽到相同印号。
      </p>
      <div>
        <a href={hobbyChecklistUrl} target="_blank" rel="noreferrer">Topps 官方卡目 ↗</a><a
          href={hobbyOddsUrl}
          target="_blank"
          rel="noreferrer"
        >
          Hobby 官方赔率 ↗
        </a>
      </div>
    </details>
  </main>
</dialog>

{#if current}
  {#key current.id}
    <CardInspector
      card={current}
      initialBack={!current.frontUrl && !!current.backUrl}
      index={currentIndex}
      total={filtered.length}
      onstep={nextCard}
      onclose={closeCard}
    />
  {/key}
{/if}

<style>
  .sim-tag {
    pointer-events: none;
    position: absolute;
    bottom: 4px;
    right: 4px;
    padding: 2px 5px;
    border-radius: 4px;
    background: #142238cd;
    color: white;
    font-size: 10px;
  }
  dialog {
    color: #262521;
    border: 0;
  }
  button {
    color: inherit;
  }
  .room {
    position: fixed;
    inset: 0;
    box-sizing: border-box;
    width: 100%;
    height: 100dvh;
    max-width: none;
    max-height: none;
    margin: 0;
    padding: 0;
    background: #f6f4ef;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .room::backdrop {
    background: #f6f4ef;
  }
  .room:focus {
    outline: none;
  }
  main {
    width: min(1400px, 100%);
    margin: auto;
    padding: clamp(22px, 3vw, 46px) clamp(19px, 4.4vw, 64px) 48px;
  }
  header,
  .tools,
  .overview > div,
  nav,
  .search,
  .back-to-pack,
  .caption,
  .pager,
  .owned,
  .record-owned {
    display: flex;
    align-items: center;
  }
  header {
    gap: clamp(24px, 4vw, 64px);
    padding-bottom: 24px;
    border-bottom: 1px solid #c9c6bc;
  }
  .heading-copy {
    margin-right: auto;
  }
  h1,
  p {
    margin: 0;
  }
  h1 {
    font-weight: 630;
    letter-spacing: -0.055em;
    line-height: 1.13;
    font-size: clamp(32px, 4vw, 51px);
  }
  .series {
    font-size: clamp(11px, 1.3vw, 14px);
    margin-top: 8px;
    color: #625e55;
  }
  .back-to-pack,
  .pager button {
    justify-content: center;
    gap: 7px;
    border-radius: 30px;
    border: 1px solid #ccc9be;
    background: transparent;
    padding: 9px 14px;
    font-size: 12px;
    min-height: 38px;
  }
  .back-to-pack:hover,
  .pager button:hover:enabled {
    background: #eae7df;
  }
  .overview {
    width: clamp(155px, 17vw, 230px);
  }
  .overview > div {
    justify-content: space-between;
    gap: 12px;
  }
  .overview span {
    color: #635f55;
    font-size: 12px;
  }
  .overview strong {
    font-size: 16px;
    font-weight: 550;
    font-variant-numeric: tabular-nums;
  }
  .overview small {
    color: #6c685e;
    font-size: 12px;
    font-weight: 400;
  }
  progress {
    display: block;
    width: 100%;
    height: 3px;
    margin-top: 8px;
    border: 0;
    appearance: none;
    background: #dbd8cd;
    color: #43473e;
  }
  progress::-webkit-progress-bar {
    background: #dbd8cd;
  }
  progress::-webkit-progress-value {
    background: #43473e;
  }
  progress::-moz-progress-bar {
    background: #43473e;
  }
  .tools {
    position: sticky;
    top: 0;
    z-index: 3;
    padding: 9px 0;
    background: #f6f4eff7;
    justify-content: space-between;
    gap: 14px;
    margin: 15px 0 10px;
  }
  nav {
    gap: 5px;
  }
  nav button {
    border: 0;
    background: none;
    min-height: 38px;
    padding: 8px 13px;
    border-radius: 30px;
    font-size: 13px;
    white-space: nowrap;
    color: #524f47;
  }
  nav button:hover {
    background: #e9e6dd;
  }
  nav .chosen,
  nav .chosen:hover {
    background: #2f322e;
    color: white;
  }
  .search {
    min-width: 0;
    gap: 8px;
    border-bottom: 1px solid #c5c2b8;
    color: #67665d;
    padding: 8px 2px;
  }
  .search input {
    min-width: 0;
    width: 185px;
    background: none;
    border: none;
    outline: none;
    font-size: 13px;
  }
  .search:focus-within {
    border-bottom-color: #333b31;
  }
  .results {
    outline: none;
    scroll-margin-top: 62px;
  }
  .count {
    color: #6b675e;
    font-size: 11px;
    margin: 12px 0 15px;
    font-variant-numeric: tabular-nums;
  }
  .load-error {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 14px 0;
    font-size: 13px;
  }
  .load-error button {
    border: 1px solid #ccc9be;
    border-radius: 20px;
    padding: 6px 12px;
    background: transparent;
  }
  .card-grid {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 30px clamp(15px, 1.9vw, 27px);
  }
  .tile {
    border: 0;
    background: none;
    padding: 0;
    min-width: 0;
    text-align: left;
    align-self: start;
  }
  .tile-art {
    isolation: isolate;
    container-type: size;
    width: 100%;
    display: grid;
    place-items: center;
    position: relative;
    width: 100%;
    aspect-ratio: 1 / 1.14;
    border-bottom: 1px solid #d3cfc4;
    background: radial-gradient(ellipse at 44% 40%, #f4f2eb, #e9e6dc 86%);
  }
  .tile:focus-visible {
    outline: 2px solid #35685a;
    outline-offset: 4px;
  }
  .caption {
    justify-content: space-between;
    align-items: baseline;
    gap: 5px;
    margin-top: 10px;
  }
  .tile strong,
  .record strong {
    display: block;
    font-size: clamp(14px, 1.2vw, 17px);
    font-weight: 590;
    line-height: 1.23;
    letter-spacing: -0.033em;
  }
  .tile-meta,
  .number {
    color: #665f54;
    font: 11px var(--mono);
  }
  .team,
  .record small {
    display: block;
    color: #68635a;
    font-size: 11px;
    line-height: 1.45;
    margin-top: 3px;
  }
  .tile-meta {
    flex: none;
  }
  .owned {
    position: absolute;
    right: 6px;
    top: 6px;
    gap: 4px;
    background: #f6f4efef;
    border: 1px solid #d6d2c8;
    border-radius: 12px;
    padding: 3px 7px;
    font-size: 11px;
  }
  @media (min-width: 651px) and (max-width: 1000px) {
    .card-grid {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
    nav {
      gap: 0;
    }
    nav button {
      padding-inline: 9px;
    }
  }
  .missing {
    font-size: 12px;
    color: #69665c;
  }
  .image-status {
    color: #756f62;
    font-size: 10px;
    flex: none;
  }
  .provenance {
    margin-top: 35px;
    padding-top: 16px;
    border-top: 1px solid #d9d6cd;
    font-size: 12px;
    line-height: 1.7;
    color: #5b584f;
  }
  .provenance summary {
    cursor: pointer;
    width: fit-content;
  }
  .provenance p {
    margin: 8px 0;
    max-width: 70ch;
  }
  .provenance a {
    margin-right: 15px;
  }
  .record-list {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 26px;
  }
  .record {
    display: flex;
    align-items: center;
    gap: 11px;
    border: 0;
    border-top: 1px solid #ddd9cf;
    background: transparent;
    padding: 13px 2px;
    text-align: left;
    min-width: 0;
  }
  .record:hover {
    background: #eeece5;
  }
  .number {
    min-width: 3.5em;
    font-size: 12px;
    color: #655e51;
    overflow-wrap: anywhere;
  }
  .record-main {
    flex: 1;
    min-width: 0;
  }
  .record small {
    overflow-wrap: anywhere;
  }
  .record-owned {
    gap: 3px;
    font-size: 12px;
  }
  .pager {
    justify-content: center;
    gap: 18px;
  }
  .pager {
    margin-top: 30px;
  }
  .pager button {
    padding: 8px 14px;
    font-size: 12px;
  }
  .pager span {
    font-size: 12px;
    color: #666258;
  }
  button:disabled {
    opacity: 0.4;
  }
  .empty {
    padding: 45px 10px;
    text-align: center;
    color: #686359;
    font-size: 14px;
  }
  @media (max-width: 650px) {
    header {
      position: relative;
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 13px;
      padding-bottom: 15px;
    }
    .back-to-pack {
      grid-column: 2;
      grid-row: 1;
      align-self: start;
    }
    .overview {
      width: 100%;
      grid-column: 1/-1;
    }
    .overview span,
    .overview small {
      font-size: 10px;
    }
    .overview strong {
      font-size: 13px;
    }
    progress {
      margin-top: 4px;
      height: 2px;
    }
    .tools {
      flex-direction: column;
      align-items: stretch;
      gap: 8px;
      margin-top: 12px;
    }
    .results {
      scroll-margin-top: 105px;
    }
    nav {
      gap: 3px;
      justify-content: space-between;
      overflow-x: auto;
      padding: 2px 1px;
    }
    nav button {
      font-size: 12px;
      padding: 7px 9px;
      min-height: 35px;
    }
    .search {
      align-self: stretch;
    }
    .search input {
      width: 100%;
      font-size: 16px;
    }
    .count {
      margin: 10px 0;
    }
    .card-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 21px 14px;
    }
    .tile strong {
      font-size: 14px;
    }
    .tile-meta {
      font-size: 10px;
    }
    .record-list {
      grid-template-columns: 1fr;
    }
  }
</style>
