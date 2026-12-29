<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import HoloCard from '../experience/HoloCard.svelte';
  import type { ExperienceCard } from '../experience/types';
  import { appState } from '../app-state.svelte';
  import Icon from './Icon.svelte';

  let {
    src,
    master,
    composite,
    reverse = false,
    title,
    side,
    preview,
    printWidth,
    printHeight,
    showRaw = false,
    ontoggle,
    onclose,
  }: {
    src: string;
    master?: string;
    composite?: ExperienceCard;
    reverse?: boolean;
    title: string;
    side: string;
    preview?: string;
    printWidth?: number;
    printHeight?: number;
    showRaw?: boolean;
    ontoggle?: () => void;
    onclose: () => void;
  } = $props();

  type Point = { x: number; y: number };
  let dialog: HTMLDialogElement;
  let viewport: HTMLDivElement;
  let width = $state(0),
    height = $state(0);
  let naturalWidth = $state(untrack(() => printWidth ?? 0)),
    naturalHeight = $state(untrack(() => printHeight ?? 0));
  let decoded = $state(false);
  let high = $state(untrack(() => !!master && !showRaw));
  const selected = $derived(!showRaw && high && master ? master : src);
  const artwork = $derived(
    !!composite && !showRaw && (appState.foil || (!reverse && !!composite.derivedVisual)),
  );
  const referenceOnly = $derived(!reverse && composite?.imageKind === 'parallel');
  function resized(w: number, h: number) {
    const previous = { x: x / (naturalWidth * scale || 1), y: y / (naturalHeight * scale || 1) };
    naturalWidth = w;
    naturalHeight = h;
    zoom = Math.min(zoom, maxZoom);
    pan(previous.x * w * scale, previous.y * h * scale);
    decoded = true;
  }
  $effect(() => {
    decoded = false;
    failed = false;
    const url = selected;
    if (!artwork) return;
    const image = new Image();
    image.onload = () => resized(image.naturalWidth, image.naturalHeight);
    image.onerror = () => {
      if (high && master) high = false;
      else failed = true;
    };
    image.src = url;
    return () => {
      image.onload = null;
      image.onerror = null;
    };
  });
  let zoom = $state(1),
    x = $state(0),
    y = $state(0);
  let failed = $state(false);
  const points = new Map<number, Point>();
  let fit = $derived(
    naturalWidth && width ? Math.min(width / naturalWidth, height / naturalHeight) : 1,
  );
  let maxZoom = $derived(Math.max(2, 1 / fit));
  let scale = $derived(fit * zoom);

  function bound(value: number, size: number, frame: number) {
    const limit = Math.max(0, (size - frame) / 2);
    return Math.min(limit, Math.max(-limit, value));
  }
  function pan(dx: number, dy: number, z = zoom) {
    x = bound(dx, naturalWidth * fit * z, width);
    y = bound(dy, naturalHeight * fit * z, height);
  }
  function zoomTo(value: number, anchor: Point = { x: 0, y: 0 }, to = anchor) {
    const next = Math.min(maxZoom, Math.max(1, value));
    const ratio = next / zoom;
    pan(to.x - (anchor.x - x) * ratio, to.y - (anchor.y - y) * ratio, next);
    zoom = next;
  }
  function position(event: MouseEvent | PointerEvent) {
    const rect = viewport.getBoundingClientRect();
    return {
      x: event.clientX - rect.left - rect.width / 2,
      y: event.clientY - rect.top - rect.height / 2,
    };
  }
  function start(event: PointerEvent) {
    if (event.button !== 0) return;
    viewport.setPointerCapture(event.pointerId);
    points.set(event.pointerId, position(event));
  }
  function move(event: PointerEvent) {
    const previous = points.get(event.pointerId);
    if (!previous) return;
    const current = position(event);
    const other = [...points.entries()].find(([id]) => id !== event.pointerId)?.[1];
    points.set(event.pointerId, current);
    if (other) {
      const distance = (p: Point) => Math.hypot(p.x - other.x, p.y - other.y);
      const midpoint = (p: Point) => ({ x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 });
      if (distance(previous) > 0)
        zoomTo(
          (zoom * distance(current)) / distance(previous),
          midpoint(previous),
          midpoint(current),
        );
    } else {
      pan(x + current.x - previous.x, y + current.y - previous.y);
    }
  }
  function shortcut(event: KeyboardEvent) {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    switch (event.key) {
      case '+':
      case '=':
        zoomTo(zoom * 1.5);
        break;
      case '-':
        zoomTo(zoom / 1.5);
        break;
      case '0':
        zoomTo(1);
        break;
      case 'ArrowRight':
        pan(x - 64, y);
        break;
      case 'ArrowLeft':
        pan(x + 64, y);
        break;
      case 'ArrowUp':
        pan(x, y + 64);
        break;
      case 'ArrowDown':
        pan(x, y - 64);
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }
  onMount(() => {
    dialog.showModal();
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey || !event.deltaY) return;
      event.preventDefault();
      zoomTo(zoom * (event.deltaY > 0 ? 1 / 1.14 : 1.14), position(event));
    }
    viewport.addEventListener('wheel', wheel, { passive: false });
    const resize = new ResizeObserver(() => {
      width = viewport.clientWidth;
      height = viewport.clientHeight;
      zoomTo(zoom);
    });
    resize.observe(viewport);
    return () => {
      resize.disconnect();
      viewport.removeEventListener('wheel', wheel);
      dialog.close();
    };
  });
</script>

<dialog
  class="loupe"
  aria-label="原图放大检视"
  bind:this={dialog}
  onkeydown={shortcut}
  oncancel={(e) => {
    e.preventDefault();
    onclose();
  }}
>
  <header>
    <strong>{title}</strong><span>{side}</span>
    {#if master && !showRaw}<button
        class="compare"
        onclick={() => {
          decoded = false;
          failed = false;
          high = !high;
        }}
      >
        {high ? '标准' : '高清母版'}
      </button>{/if}
    {#if ontoggle}
      <button class="compare" onclick={ontoggle}>
        {showRaw ? '返回校正图' : referenceOnly ? '查看参考图' : '查看原图'}
      </button>
    {/if}
    <button class="close" onclick={onclose} aria-label="关闭放大">
      <Icon name="close" size={19} />
    </button>
  </header>
  <div
    class="viewport"
    bind:this={viewport}
    role="group"
    aria-label="原图，可拖动平移或双指缩放"
    onpointerdown={start}
    onpointermove={move}
    onlostpointercapture={(e) => points.delete(e.pointerId)}
    ondblclick={(e) => zoomTo(zoom > 1.05 ? 1 : Math.min(2, maxZoom), position(e))}
    style:--print-w={naturalWidth * scale + 'px'}
    style:--print-h={naturalHeight * scale + 'px'}
    style:--print-x={x + 'px'}
    style:--print-y={y + 'px'}
  >
    {#if composite && artwork && !failed}
      <div class="composition">
        <HoloCard
          card={{
            ...composite,
            ...(reverse ? { backPrintUrl: selected } : { frontPrintUrl: selected }),
            layerUrl:
              high || !master
                ? (composite.layerMasterUrl ?? composite.layerUrl)
                : composite.layerUrl,
          }}
          showBack={reverse}
          interactive={false}
          reducedMotion
          foilEnabled={appState.foil}
        />
      </div>
    {:else}
      {#if !decoded && preview}<img
          src={preview}
          aria-hidden="true"
          alt=""
          draggable="false"
        />{/if}
      {#if failed}
        <p>原图加载失败。<a href={src} target="_blank" rel="noreferrer">打开图片文件 ↗</a></p>
      {:else}
        <img
          src={selected}
          alt={title + ' ' + side}
          draggable="false"
          decoding="async"
          style:opacity={decoded ? 1 : 0}
          onload={(e) => {
            const image = e.currentTarget as HTMLImageElement;
            resized(image.naturalWidth, image.naturalHeight);
          }}
          onerror={() => {
            if (!showRaw && high && master) high = false;
            else failed = true;
          }}
        />
      {/if}
    {/if}
  </div>
  <footer>
    {#if naturalWidth}<span class="dimensions">{naturalWidth} × {naturalHeight}</span>{/if}
    <div class="controls" role="group" aria-label="图像缩放">
      <button onclick={() => zoomTo(zoom / 1.5)} disabled={zoom <= 1.001} aria-label="缩小">
        −
      </button>
      <output aria-label="图像比例">{Math.round(scale * 100)}%</output>
      <button
        onclick={() => zoomTo(zoom * 1.5)}
        disabled={zoom >= maxZoom - 0.001 || !naturalWidth}
        aria-label="放大一级"
      >
        +
      </button>
      <button class="fit" onclick={() => zoomTo(1)}>适应屏幕</button>
    </div>
  </footer>
</dialog>

<style>
  .loupe {
    inset: 0;
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100dvh;
    max-width: none;
    max-height: none;
    border: none;
    background: #1e201f;
    color: #f3f1ec;
    overflow: hidden;
  }
  .loupe[open] {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
  }
  .loupe::backdrop {
    background: #1e201f;
  }
  header,
  footer {
    display: flex;
    align-items: center;
    padding: 10px clamp(15px, 3vw, 44px);
    gap: 10px;
  }
  header {
    border-bottom: 1px solid #ffffff18;
  }
  header strong {
    min-width: 0;
    text-overflow: ellipsis;
    white-space: nowrap;
    overflow: hidden;
    font-size: 16px;
    font-weight: 560;
  }
  header span,
  .dimensions {
    flex-shrink: 0;
    font-size: 12px;
    color: #bdc0b9;
  }
  .viewport {
    position: relative;
    overflow: hidden;
    margin: 12px;
    touch-action: none;
    user-select: none;
    cursor: grab;
  }
  .viewport:active {
    cursor: grabbing;
  }
  .viewport .composition,
  .viewport img {
    width: var(--print-w);
    height: var(--print-h);
    transform: translate(calc(-50% + var(--print-x)), calc(-50% + var(--print-y)));
    position: absolute;
    left: 50%;
    top: 50%;
    max-width: none;
    max-height: none;
    pointer-events: none;
  }
  .composition :global(.holo-card) {
    width: 100%;
    height: 100%;
    max-width: none;
    max-height: none;
  }
  .viewport p {
    position: relative;
    width: fit-content;
    margin-inline: auto;
    padding: 8px 14px;
    color: white;
    background: #262925ef;
    border-radius: 5px;
    text-align: center;
    margin-top: 30vh;
  }
  footer {
    position: relative;
    justify-content: center;
    border-top: 1px solid #ffffff18;
    padding-bottom: max(10px, env(safe-area-inset-bottom));
  }
  .dimensions {
    position: absolute;
    left: clamp(15px, 3vw, 44px);
    font: 11px var(--mono);
  }
  button {
    background: transparent;
    color: inherit;
    border: none;
    min-width: 40px;
    min-height: 40px;
    border-radius: 22px;
  }
  button:hover:enabled {
    background: #ffffff14;
  }
  button:disabled {
    opacity: 0.35;
  }
  .close {
    display: grid;
    place-items: center;
    margin-left: auto;
  }
  .compare {
    flex-shrink: 0;
    color: #e8ebe4;
    border: 1px solid #ffffff38;
    padding: 0 12px;
    font-size: 12px;
  }
  .controls {
    display: flex;
    align-items: center;
    padding: 2px 6px;
    background: #303330;
    border-radius: 28px;
  }
  .controls button {
    font-size: 20px;
  }
  .controls output {
    min-width: 50px;
    text-align: center;
    font: 12px var(--mono);
  }
  .controls .fit {
    font-size: 12px;
    min-width: 76px;
  }
  @media (max-width: 560px) {
    .dimensions {
      position: static;
    }
    footer {
      justify-content: space-between;
      gap: 6px;
    }
  }
</style>
