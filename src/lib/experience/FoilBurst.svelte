<script lang="ts">
  import { quality } from '../render/quality.svelte';
  import { onMount } from 'svelte';

  let {
    origin,
    onfinish,
  }: {
    origin: { x: number; y: number; width: number };
    onfinish: () => void;
  } = $props();
  let canvas: HTMLCanvasElement;

  onMount(() => {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      onfinish();
      return;
    }
    const { width, height } = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, width < 600 ? 1.6 : 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.scale(dpr, dpr);
    const colors = ['#ff9446', '#f9d175', '#1cbfc6', '#79b8ff', '#9b69e1', '#ed8bc2', '#fff8ed'];
    const pieces = Array.from(
      { length: Math.round((width < 600 ? 33 : 51) * quality.level) },
      (_, i) => {
        const side = 2 * Math.random() - 1;
        return {
          x: origin.x + side * origin.width * 0.39,
          sideways: (side + (Math.random() - 0.5) * 0.45) * origin.width * 2.16,
          upwards: origin.width * (0.92 + Math.random() * 1.64),
          delay: Math.random() * 0.125,
          size: 2.2 + Math.random() * 5,
          spin: (Math.random() - 0.5) * 15,
          phase: Math.random() * 2 * Math.PI,
          color: colors[i % colors.length],
          spark: i % 4 === 0,
        };
      },
    );
    let frame: number;
    const start = performance.now();
    const draw = (now: number) => {
      const elapsed = (now - start) / 1000;
      ctx.clearRect(0, 0, width, height);
      if (elapsed > 2.2) {
        onfinish();
        return;
      }
      if (elapsed < 0.72) {
        const pulse = elapsed / 0.72;
        const radius = origin.width * (0.32 + pulse * 1.32);
        ctx.save();
        ctx.translate(origin.x, origin.y - origin.width * 0.25 * pulse);
        ctx.scale(1, 0.66);
        const halo = ctx.createRadialGradient(0, 0, radius * 0.14, 0, 0, radius);
        halo.addColorStop(0, '#fff0bc99');
        halo.addColorStop(0.31, '#ffdca062');
        halo.addColorStop(0.7, '#75c6da2c');
        halo.addColorStop(1, '#9bcddf00');
        ctx.globalAlpha = Math.pow(1 - pulse, 1.6);
        ctx.fillStyle = halo;
        ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
        const edge = ctx.createLinearGradient(-radius, 0, radius, 0);
        edge.addColorStop(0, '#c98b5200');
        edge.addColorStop(0.27, '#d8a16bc4');
        edge.addColorStop(0.53, '#fff3cf');
        edge.addColorStop(0.75, '#84c1d8c9');
        edge.addColorStop(1, '#acc6ed00');
        ctx.strokeStyle = edge;
        ctx.lineWidth = (1 - pulse) * 2;
        ctx.beginPath();
        ctx.ellipse(0, 0, radius * 1.12, radius, -0.2, Math.PI * 1.05, Math.PI * 1.96);
        ctx.stroke();
        ctx.restore();
      }
      for (const bit of pieces) {
        const t = elapsed - bit.delay;
        if (t < 0) continue;
        const y = origin.y - bit.upwards * t + origin.width * 1.28 * t * t;
        if (y < -10 || y > height + 10) continue;
        const angle = bit.phase + t * bit.spin;
        const x = bit.x + bit.sideways * (1 - Math.exp(-1.9 * t)) + Math.sin(angle) * 8 * t;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);
        ctx.scale(0.22 + 0.78 * Math.abs(Math.cos(angle)), 1);
        ctx.fillStyle = bit.color;
        ctx.globalAlpha = Math.min(0.96, Math.max(0, 1.68 - elapsed) * 1.42);
        const s = bit.size;
        ctx.beginPath();
        ctx.moveTo(-s, -s * 0.2);
        ctx.lineTo(s, -s * 0.55);
        if (bit.spark) {
          ctx.lineTo(s * 0.16, 0);
          ctx.lineTo(0, s * 1.2);
          ctx.lineTo(-s * 0.24, 0.3);
        } else ctx.lineTo(s * 0.35, s * 0.46);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  });
</script>

<div
  class="release-light"
  style:--origin-x={origin.x + 'px'}
  style:--origin-y={origin.y + 'px'}
  style:--fan-width={origin.width * 2.85 + 'px'}
  aria-hidden="true"
>
  <span class="release-rays"></span>
  <span class="release-ring"></span>
</div>
<canvas bind:this={canvas} aria-hidden="true"></canvas>

<style>
  canvas {
    position: absolute;
    inset: 0;
    z-index: 3;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .release-light {
    position: absolute;
    inset: 0;
    z-index: 3;
    pointer-events: none;
  }
  .release-light span {
    position: absolute;
    left: var(--origin-x);
    top: var(--origin-y);
  }
  .release-rays {
    width: min(var(--fan-width), 112vw);
    height: min(45svh, 355px);
    transform-origin: 50% 100%;
    background: conic-gradient(
      from 293deg at 50% 100%,
      transparent 0deg,
      #ffab7c55 12deg,
      #ffd47cdd 23deg,
      #fff1c677 31deg,
      transparent 36deg,
      #e1aaffaa 40deg,
      #a78bffa9 48deg,
      transparent 55deg,
      #a1f6ffd9 60deg,
      #45d4f3af 67deg,
      #9fecda99 81deg,
      transparent 102deg
    );
    mask-image: linear-gradient(0deg, #000 6%, #000e 35%, #0008 65%, transparent 100%);
    animation: open-rays 1030ms ease-out both;
  }
  .release-ring {
    width: min(var(--fan-width), 97vw);
    aspect-ratio: 2.1;
    border: 2px solid #fffcf4;
    border-left-color: #fabc8ac2;
    border-right-color: #83d6edc2;
    border-radius: 50%;
    box-shadow:
      0 0 11px #e4f9ffb0,
      inset 0 0 8px #fff4c68c;
    animation: open-ring 780ms ease-out both;
  }
  @keyframes open-rays {
    0% {
      opacity: 0;
      transform: translate(-50%, -100%) rotate(-13deg) scale(0.17, 0.21);
    }
    18% {
      opacity: 1;
      transform: translate(-50%, -100%) rotate(-4deg) scale(0.83, 0.86);
    }
    49% {
      opacity: 0.72;
    }
    100% {
      opacity: 0;
      transform: translate(-50%, -100%) rotate(7deg) scale(1.22, 1.15);
    }
  }
  @keyframes open-ring {
    0% {
      opacity: 0.24;
      transform: translate(-50%, -50%) rotate(-10deg) scale(0.17);
    }
    24% {
      opacity: 0.88;
    }
    100% {
      opacity: 0;
      transform: translate(-50%, -52%) rotate(-10deg) scale(1.14);
    }
  }
</style>
