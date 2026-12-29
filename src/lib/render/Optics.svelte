<script lang="ts">
  import { drawFoil } from './surface';
  import type { Finish } from './material';
  import { quality } from './quality.svelte';
  let {
    material,
    x,
    y,
    aspect,
    texture,
    still,
  }: { material: Finish; x: number; y: number; aspect: number; texture?: string; still: boolean } =
    $props();
  let surface: HTMLCanvasElement;
  let width = $state(0);
  let image = $state.raw<HTMLImageElement>();
  let ready = $state(false),
    gpu = $state(0);
  let u = 0,
    v = 0;
  $effect(() => {
    const refresh = () => gpu++;
    window.addEventListener('cardlab-gpu', refresh);
    return () => window.removeEventListener('cardlab-gpu', refresh);
  });
  $effect(() => {
    image = undefined;
    if (!texture) return;
    const img = new Image();
    img.onload = () => (image = img);
    img.src = texture;
    return () => {
      img.onload = null;
    };
  });
  $effect(() => {
    void gpu;
    const targetWidth = width;
    if (!targetWidth) return;
    const mx = x,
      my = y,
      mat = material,
      level = quality.level,
      ratio = aspect,
      src = image,
      immediate = still;
    let id = 0;
    function draw() {
      u += (mx - u) * (immediate ? 1 : 0.35);
      v += (my - v) * (immediate ? 1 : 0.35);
      ready = drawFoil(surface, mat, u, v, level, ratio, targetWidth, src);
      if (ready && Math.abs(u - mx) + Math.abs(v - my) > 0.003) id = requestAnimationFrame(draw);
    }
    id = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(id);
  });
</script>

<canvas bind:this={surface} bind:clientWidth={width} class="optics" class:ready aria-hidden="true"
></canvas>

<style>
  .optics {
    visibility: hidden;
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .ready {
    visibility: visible;
  }
</style>
