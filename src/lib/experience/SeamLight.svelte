<script lang="ts">
  import { onMount } from 'svelte';
  import type { TearGeometry } from './tear';
  import { weather } from './reveal-director';

  let {
    direction,
    progress,
    geometry,
    field,
    speed,
    release,
    compact,
  }: {
    direction: number;
    progress: number;
    geometry: TearGeometry;
    field: number;
    speed: number;
    release: boolean;
    compact: boolean;
  } = $props();
  let surface: HTMLCanvasElement;

  // The canvas lives on the moving wrapper plane. Its roots follow the real
  // torn vertices even when the player steers or drags right-to-left.
  onMount(() => {
    const ctx = surface.getContext('2d');
    if (!ctx) return;
    const heights = new Float32Array(36);
    let frame = 0,
      last = 0;
    function draw(now: number) {
      frame = requestAnimationFrame(draw);
      if (now - last < (compact ? 32 : 21)) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now * 0.001;
      const strength = Math.min(1, progress * 7);
      const xOf = (s: number) => 110 + 100 * (direction > 0 ? s : 1 - s);
      const yOf = (x: number) => 125 + geometry.yAt(Math.max(0, Math.min(100, x - 110))) * 1.6;
      ctx!.setTransform(2, 0, 0, 2, 0, 0);
      ctx!.clearRect(0, 0, 320, 170);
      ctx!.globalCompositeOperation = 'lighter';
      ctx!.lineJoin = 'round';
      ctx!.lineCap = 'round';
      const stroke = (path: Path2D, width: number, color: string, opacity: number) => {
        ctx!.globalAlpha = Math.max(0, Math.min(1, opacity * strength));
        ctx!.lineWidth = width;
        ctx!.strokeStyle = color;
        ctx!.stroke(path);
      };
      const base = new Path2D(),
        main = new Path2D(),
        streamers = new Path2D(),
        sparks = new Path2D();
      for (let j = 0; j <= 96; j++) {
        const x = xOf((j / 96) * progress);
        base.lineTo(x, yOf(x));
      }
      const intensity = 0.7 + speed * 0.3;
      // Independent filaments lift off in sequence. Blend the travelling wave
      // with fixed jagged detail so the field moves without strobing.
      for (let i = 0; i < heights.length; i++) {
        const u = (i + 0.5) / heights.length;
        const seed = weather(field, i) / 4294967296;
        const target = u < progress ? 1 : 0;
        heights[i] += (target - heights[i]) * (1 - Math.exp(-dt * (target ? 18 : 11)));
        if (heights[i] < 0.03 || u > progress + 0.03) continue;
        const x0 = xOf(u),
          y0 = yOf(x0);
        const strong = i % 7 === 2;
        const path = strong ? main : streamers;
        const phase = t * 5.4 + seed * 6.28;
        const length =
          heights[i] *
          (strong ? 83 + progress * 54 : 12 + seed * 41) *
          (0.84 + 0.16 * Math.sin(phase));
        const drift = (u - 0.5) * 1.22 + Math.sin(phase * 0.37) * 0.19;
        path.moveTo(x0, y0);
        const steps = strong ? 29 : 12;
        for (let k = 1; k <= steps; k++) {
          const p = k / steps,
            d = p * length;
          const noise = weather(field + i, k) / 4294967296 - 0.5;
          const wave =
            Math.sin(d * 0.18 - t * 10 + seed * 4) * 2.6 +
            Math.sin(d * 0.074 - t * 4.2 + seed * 7) * 6;
          const x = x0 + drift * d + Math.min(1, d * 0.09) * (wave + noise * (strong ? 7 : 3));
          const y = y0 - d;
          path.lineTo(x, y);
          if (strong && k % 8 === 4) {
            streamers.moveTo(x, y);
            streamers.lineTo(x + noise * 18, y - 7);
            streamers.lineTo(x + noise * 16, y - 12);
            streamers.lineTo(x + noise * 36, y - 19);
          }
        }
        const life = (t * (1.1 + seed) + seed * 26) % 1;
        const sx = x0 + Math.sin(seed * 111) * life * 26,
          sy = y0 - life * (22 + seed * 43);
        sparks.moveTo(sx, sy);
        sparks.lineTo(sx + drift * 2, sy - 2.5 * (1 - life));
      }
      const tip = xOf(progress),
        top = yOf(tip);
      const glow = ctx!.createRadialGradient(tip, top, 0, tip, top, 32);
      glow.addColorStop(0, '#f2feff');
      glow.addColorStop(0.17, '#79caffb0');
      glow.addColorStop(1, '#2384f600');
      ctx!.fillStyle = glow;
      ctx!.globalAlpha = strength * intensity;
      ctx!.fillRect(tip - 32, top - 32, 64, 64);
      stroke(streamers, 2, '#398aff', 0.08);
      stroke(streamers, 0.29, '#9fd8ff', 0.47);
      stroke(main, 4, '#468cff', 0.12);
      stroke(main, 1.6, '#69baff', 0.31);
      stroke(main, 0.54, '#e1f8ff', intensity);
      stroke(base, 9, '#438aff', 0.13);
      stroke(base, 3.6, '#77caff', 0.42);
      stroke(base, 1.1, '#ffffff', 1);
      stroke(sparks, 0.64, '#e0f5ff', 0.83);
    }
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  });
</script>

<canvas
  bind:this={surface}
  class="seam-light"
  class:release
  width="640"
  height="340"
  aria-hidden="true"
></canvas>

<style>
  .release {
    opacity: 0;
    transition: opacity 228ms cubic-bezier(0.54, 0, 0.65, 1);
  }
  .seam-light {
    position: absolute;
    left: -110%;
    top: -78.125%;
    width: 320%;
    height: 106.25%;
    z-index: 3;
    transform: translateZ(7px);
    pointer-events: none;
    mask-image: linear-gradient(transparent, #000 19%);
  }
</style>
