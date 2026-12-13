<script lang="ts">
  import { SpringValue, stepSprings } from './spring';
  import { clamp, type TearGeometry } from './tear';

  let {
    width,
    height,
    packWidth,
    packHeight,
    x,
    y,
    rotation,
    direction,
    progress,
    time,
    flight,
    geometry,
  }: {
    width: number;
    height: number;
    packWidth: number;
    packHeight: number;
    x: number;
    y: number;
    rotation: number;
    direction: number;
    progress: number;
    time: number;
    flight: number;
    geometry: TearGeometry;
  } = $props();
  let surface: HTMLCanvasElement;
  // Each band is exposed at its own position along the torn edge. The shared
  // oscillating edges keep neighboring colors joined as they climb outward.
  // Adapted from the MIT PRISM src/main.js light-jet geometry.
  const colors = ['#fc416e', '#ff9540', '#ffd05a', '#54d6a8', '#50b1fc', '#8a6cff', '#f46ee6'];
  const count = 36;
  const bands = Array.from({ length: count }, () => new SpringValue(0, 0.36, 0.16));
  const ratio = typeof window === 'undefined' ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
  let previousTime = -1;

  $effect(() => {
    const ctx = surface?.getContext('2d');
    if (!ctx) return;
    const dt = previousTime < 0 ? 1 / 60 : time - previousTime;
    previousTime = time;
    const reach = Math.max(80, height / 2 + y - packHeight * 0.21 + 70);
    const tail = reach * clamp((flight - 0.23) / 0.54, 0, 1) ** 2;
    const seam = (edge: number) => (0.022 + (0.956 * edge) / count) * 100;
    const xs = Array.from({ length: count + 1 }, (_, i) => (seam(i) / 100 - 0.5) * packWidth);
    const ys = xs.map((_, i) => (geometry.yAt(seam(i)) / 100 - 0.5) * packHeight + 3);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.translate(width / 2 + x, height / 2 + y);
    ctx.rotate((rotation * Math.PI) / 180);
    for (let i = 0; i < count; i++) {
      const position = seam(i + 0.5) / 100;
      bands[i].to = (direction > 0 ? position : 1 - position) <= progress ? 1 : 0;
    }
    stepSprings(bands, dt);
    // Precompute shared vertices once. All distances and wave phases are expressed
    // in pack pixels so the opening width and taper survive viewport changes.
    const step = Math.max(4, packWidth * 0.023);
    const point = (edge: number, d: number) => {
      const slope = xs[edge] / (packWidth * 0.48);
      const wave =
        Math.min(1, d / 65) *
        packWidth *
        0.016 *
        Math.sin((d / (packWidth * 0.2)) * Math.PI * 2 - time * 7.6 + edge * 0.27);
      return [xs[edge] + slope * d + wave, ys[edge] - d];
    };
    const rows = Math.ceil((reach * 1.2) / step) + 1;
    const edges = xs.map((_, edge) => {
      if (!((bands[edge]?.x ?? 0) > 0.001 || (bands[edge - 1]?.x ?? 0) > 0.001)) return [];
      return Array.from({ length: rows }, (_, j) => point(edge, j * step));
    });
    for (let i = 0; i < count; i++) {
      const length = Math.min(reach * 1.18, reach * bands[i].x);
      if (bands[i].x <= 0.001 || length <= tail + 1) continue;
      const first = Math.ceil(tail / step),
        last = Math.floor(length / step);
      const left = point(i, tail);
      ctx.beginPath();
      ctx.moveTo(left[0], left[1]);
      for (let j = first; j <= last; j++) ctx.lineTo(edges[i][j][0], edges[i][j][1]);
      const tip = point(i, length),
        otherTip = point(i + 1, length);
      ctx.lineTo(tip[0], tip[1]);
      ctx.lineTo(otherTip[0], otherTip[1]);
      for (let j = last; j >= first; j--) ctx.lineTo(edges[i + 1][j][0], edges[i + 1][j][1]);
      const end = point(i + 1, tail);
      ctx.lineTo(end[0], end[1]);
      ctx.closePath();
      const color = colors[i % colors.length];
      const ink = ctx.createLinearGradient(
        0,
        ys[i] - tail,
        0,
        ys[i] - tail - Math.min(35, length - tail),
      );
      ink.addColorStop(0, '#fff4e5');
      ink.addColorStop(1, color);
      ctx.fillStyle = ink;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 0.85;
      ctx.stroke();
    }
  });
</script>

<canvas
  bind:this={surface}
  width={Math.round(width * ratio)}
  height={Math.round(height * ratio)}
  aria-hidden="true"
  class="tear-ribbons"
></canvas>

<style>
  .tear-ribbons {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 2;
  }
</style>
