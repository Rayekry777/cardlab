<script lang="ts">
  import { untrack } from 'svelte';
  import { loadImage } from './project';
  let {
    source,
    initial,
    apply,
    cancel,
    foil = false,
  }: {
    source: string;
    initial?: string;
    apply: (value: string) => void;
    cancel: () => void;
    foil?: boolean;
  } = $props();
  let surface: HTMLCanvasElement;
  let brush = $state(20),
    soft = $state(4),
    erase = $state(false),
    scale = $state(1);
  let history = $state.raw<ImageData[]>([]),
    cursor = $state(-1),
    working = $state(true);
  let pointer = -1;
  function ctx() {
    return surface.getContext('2d', { willReadFrequently: true })!;
  }
  function mark() {
    history = [
      ...history.slice(0, cursor + 1),
      ctx().getImageData(0, 0, surface.width, surface.height),
    ].slice(-16);
    cursor = history.length - 1;
  }
  function step(d: number) {
    cursor += d;
    ctx().putImageData(history[cursor], 0, 0);
  }
  $effect(() => {
    const c = surface,
      base = initial;
    let stopped = false;
    void (async () => {
      const img = base ? await loadImage(base) : null;
      if (stopped) return;
      c.width = 1000;
      c.height = 1400;
      if (img) ctx().drawImage(img, 0, 0, c.width, c.height);
      working = false;
      untrack(mark);
    })();
    return () => {
      stopped = true;
    };
  });
  function stroke(e: PointerEvent, begin = false) {
    if (working) return;
    if (begin) {
      pointer = e.pointerId;
      surface.setPointerCapture(pointer);
    }
    if (e.pointerId !== pointer) return;
    const box = surface.getBoundingClientRect(),
      g = ctx(),
      x = ((e.clientX - box.left) / box.width) * surface.width,
      y = ((e.clientY - box.top) / box.height) * surface.height;
    g.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    g.strokeStyle = '#fff';
    g.lineWidth = brush * 4;
    g.lineCap = 'round';
    g.filter = soft ? 'blur(' + soft * 2 + 'px)' : 'none';
    if (begin) {
      g.beginPath();
      g.moveTo(x - 0.01, y);
    }
    g.lineTo(x, y);
    g.stroke();
    g.beginPath();
    g.moveTo(x, y);
  }
  function end() {
    if (pointer >= 0) {
      pointer = -1;
      mark();
    }
  }
</script>

<div class="mask">
  <div class="bar">
    <strong>{foil ? '闪膜区域' : '人物保护区'}</strong>
    <button class:sel={!erase} onclick={() => (erase = false)}>画笔</button><button
      class:sel={erase}
      onclick={() => (erase = true)}
    >
      擦除
    </button>
    <label>半径 <input type="range" min="2" max="80" bind:value={brush} /></label>
    <label>羽化 <input type="range" min="0" max="12" bind:value={soft} /></label>
    <label>缩放 <input type="range" min="1" max="3" step=".25" bind:value={scale} /></label>
    <button disabled={cursor <= 0} onclick={() => step(-1)}>撤销</button><button
      disabled={cursor >= history.length - 1}
      onclick={() => step(1)}
    >
      重做
    </button>
    <button onclick={cancel}>取消</button><button
      class="sel"
      disabled={working}
      onclick={() => apply(surface.toDataURL())}
    >
      应用遮罩
    </button>
  </div>
  <div class="scroll">
    <div class="drawing" style:width={'min(' + scale * 90 + 'vw,' + scale * 50 + 'vh)'}>
      <img src={source} alt="编辑原图" />
      <canvas
        bind:this={surface}
        onpointerdown={(e) => stroke(e, true)}
        onpointermove={(e) => stroke(e)}
        onpointerup={end}
        onpointercancel={end}
        onlostpointercapture={end}
      ></canvas>
    </div>
  </div>
  <p>高亮区域{foil ? '应用闪膜' : '保留为主体'} · 拖动画笔，松开后可撤销</p>
</div>

<style>
  .mask {
    position: fixed;
    inset: 0;
    z-index: 100;
    background: #0c121bea;
    display: flex;
    flex-direction: column;
    gap: 18px;
    padding: 20px;
    color: white;
  }
  .bar,
  .bar label {
    display: flex;
    align-items: center;
    gap: 8px;
    justify-content: center;
    flex-wrap: wrap;
    font-size: 13px;
  }
  input {
    width: 78px;
    accent-color: #d2fa9f;
  }
  button {
    padding: 9px 12px;
    color: white;
    background: #262e38;
    border: 0;
    border-radius: 8px;
  }
  .sel {
    color: #14211d;
    background: #d2fa9f;
  }
  .scroll {
    overflow: auto;
    flex: 1;
  }
  .drawing {
    position: relative;
    margin: auto;
    aspect-ratio: 5/7;
  }
  img,
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  canvas {
    touch-action: none;
    cursor: crosshair;
    opacity: 0.56;
    filter: drop-shadow(0 0 2px cyan);
    mix-blend-mode: screen;
  }
  p {
    text-align: center;
    font-size: 13px;
  }
</style>
