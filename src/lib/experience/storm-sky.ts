import { contactFraction as contact, dischargeDuration, type Cue } from './reveal-director';

export type SkyCue = Omit<Cue, 'slot'>;

// The weather stream is decorative. Never consume anything from the pack draw.
function stream(seed: number) {
  let s = seed || 0x21b3a2;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function ramp(a: number, b: number, x: number) {
  const v = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return v * v * (3 - 2 * v);
}

// Bake one cloud bank for the life of the page. Work in small slices so first
// entry, input, and the physical pack animation do not wait for the raster.
let bank: Promise<HTMLCanvasElement | null> | undefined;
export function cloudBank() {
  return (bank ??= bakeClouds());
}

async function bakeClouds() {
  const w = 896,
    h = 560;
  const source = document.createElement('canvas');
  source.width = w;
  source.height = h;
  const ctx = source.getContext('2d');
  if (!ctx) return null;
  const sky = ctx.createImageData(w, h);
  const rnd = stream(7861);
  const samples = Float32Array.from({ length: 256 * 256 }, () => rnd() - 0.5);
  const density = new Float32Array(w * h);

  function noise(x: number, y: number) {
    const i = Math.floor(x),
      j = Math.floor(y);
    const l = i & 255,
      r = (i + 1) & 255;
    const a = (j & 255) << 8,
      b = ((j + 1) & 255) << 8;
    x -= i;
    y -= j;
    x *= x * (3 - 2 * x);
    y *= y * (3 - 2 * y);
    const top = samples[a + l] * (1 - x) + samples[a + r] * x;
    const bottom = samples[b + l] * (1 - x) + samples[b + r] * x;
    return top + (bottom - top) * y;
  }

  function clouds(x: number, y: number) {
    // Warp the large eddies before layering successively finer billows.
    let u = x + noise(x * 1.38 + 7, y * 1.38) * 0.21;
    let v = y + noise(x * 1.59 + 35, y * 1.59) * 0.21;
    let value = 0,
      gain = 1;
    for (let k = 0; k < 8; k++) {
      value += noise(u, v) * gain;
      const last = u;
      u = u * 1.61 + v * 1.29 + 14;
      v = v * 1.61 - last * 1.29 + 27;
      gain *= 0.68;
    }
    return value;
  }

  let yieldAt = performance.now() + 4;
  const scheduler = (globalThis as { scheduler?: { yield(): Promise<void> } }).scheduler;
  const pause = () =>
    scheduler?.yield?.() ?? new Promise<void>((resolve) => setTimeout(resolve, 0));
  for (let row = 0; row < h; row++) {
    const y = row / h;
    for (let col = 0; col < w; col++) {
      const x = col / w - 0.5;
      const fall = Math.hypot(x * 1.65, (y - 0.47) * 1.35);
      const base = noise(x * 5 + 9, y * 3 + 1);
      density[row * w + col] =
        clouds(x * 5.7 + 33.79, y * 3.83 + 63.27) +
        base * 0.27 +
        fall * 0.57 -
        0.245 +
        (0.4 - y) * 0.2;
    }
    if (performance.now() > yieldAt) {
      await pause();
      yieldAt = performance.now() + 4;
    }
  }

  // Look for thinner regions toward the light source. A short sample gives a
  // narrow silver lining and the longer ones give the billows their volume.
  for (let row = 0; row < h; row++) {
    const y = row / h;
    const floor = ramp(0.56, 1, y);
    const dy = Math.round((0.52 - y) * h * 0.021);
    for (let col = 0; col < w; col++) {
      const x = col / w - 0.5;
      const i = row * w + col;
      const offset = dy * w - Math.round(x * w * 0.013);
      const mass = density[i];
      const veil = ramp(-0.68, 0.15, mass);
      const inner =
        density[i + offset] * 0.48 +
        density[i + offset * 3] * 0.34 +
        density[i + offset * 6] * 0.18;
      const lit = Math.max(0, mass - inner);
      const edge = Math.max(0, mass - density[i + offset]);
      const glow = Math.exp(-x * x * 8 - (y - 0.42) ** 2 * 9);
      const shade = 1 - ramp(0.33, 0.87, Math.hypot(x * 0.98, y - 0.46)) * 0.72;
      const volume = 6 + (lit * 133 + edge * 81) * (1 - ramp(0.18, 0.55, mass));
      const haze = (1 - veil) * (62 + glow * 51) + veil * volume;
      const light = (haze + glow * 18) * shade * (1 - floor * 0.9) + rnd() * 3;
      sky.data[i * 4] = 6 + light * 0.77;
      sky.data[i * 4 + 1] = 10 + light * 0.91;
      sky.data[i * 4 + 2] = 16 + light * 1.09;
      sky.data[i * 4 + 3] = 255;
    }
    if (performance.now() > yieldAt) {
      await pause();
      yieldAt = performance.now() + 4;
    }
  }
  ctx.putImageData(sky, 0, 0);
  return source;
}

type Point = { x: number; y: number };

// A leader splits at decreasing scales. Reuse the same trace for the outer
// ionised channel and white core, rather than redrawing a new bolt per frame.
function path(a: Point, b: Point, depth: number, random: () => number, points: Point[]) {
  if (depth <= 0) {
    points.push(b);
    return;
  }
  const j = (random() - 0.5) * 0.49;
  const f = 0.37 + random() * 0.26;
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const m = { x: a.x + dx * f - dy * j, y: a.y + dy * f + dx * j };
  path(a, m, depth - 1, random, points);
  path(m, b, depth - 1, random, points);
}

type Sample = Point & { distance: number };
type Channel = {
  points: Sample[];
  trace: Path2D;
  order: number;
  start: number;
  travel: number;
  fade: number;
};

// Parameterise by distance along the actual kinks. A branch can only ignite
// once its parent reaches the junction, even on a dropped frame.
function measure(points: Point[]) {
  let length = 0;
  const samples = points.map(({ x, y }, i) => {
    if (i) length += Math.hypot(x - points[i - 1].x, y - points[i - 1].y);
    return { x, y, distance: length };
  });
  for (const sample of samples) sample.distance /= length || 1;
  return samples;
}

function segment(points: Sample[], start: number, end: number) {
  const trace = new Path2D();
  let i = 1;
  function at(t: number) {
    const a = points[i - 1],
      b = points[i];
    const f = (t - a.distance) / (b.distance - a.distance || 1);
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  }
  while (i < points.length - 1 && points[i].distance < start) i++;
  const tail = at(start);
  trace.moveTo(tail.x, tail.y);
  while (i < points.length - 1 && points[i].distance < end) {
    trace.lineTo(points[i].x, points[i].y);
    i++;
  }
  const tip = at(end);
  trace.lineTo(tip.x, tip.y);
  return { trace, tip, tail };
}

const peak = 0.26;

function channels(cue: SkyCue, w: number, h: number, level: number) {
  const rnd = stream(cue.seed);
  const radius = Math.min(w, h);
  const tear = cue.kind === 'tear';
  const bolts: Channel[] = [];
  function grow(stops: Point[], order: number, start: number, travel: number) {
    const raw = [stops[0]];
    const depth = [7, 5, 4, 3][order];
    for (let i = 1; i < stops.length; i++) path(stops[i - 1], stops[i], depth, rnd, raw);
    const points = measure(raw);
    const fade =
      order < 2 ? 0.85 : Math.min(0.87, Math.max(peak, start + travel) + 0.11 + rnd() * 0.22);
    bolts.push({ points, trace: segment(points, 0, 1).trace, order, start, travel, fade });
    if (order === 3 || (order === 2 && level === 2)) return;
    const count = order === 2 ? 1 + Number(level === 4) : (order ? 3 : 4) + Number(level > 2);
    for (let n = 0; n < count; n++) {
      const index = Math.floor(points.length * (0.09 + (0.77 * (n + rnd())) / count));
      const joint = points[index];
      const next = points[Math.min(points.length - 1, index + Math.ceil(points.length * 0.13))];
      const angle =
        Math.atan2(next.y - joint.y, next.x - joint.x) +
        (0.42 + rnd() * 0.93) * (rnd() < 0.5 ? -1 : 1);
      const length = radius * (0.11 + rnd() * 0.22) * (order === 2 ? 0.38 : 1);
      const end = { x: joint.x + Math.cos(angle) * length, y: joint.y + Math.sin(angle) * length };
      grow(
        [joint, end],
        order < 2 ? 2 : 3,
        start + joint.distance * travel + 0.012,
        0.045 + (length / radius) * 0.4,
      );
    }
  }
  const side = cue.x < w * 0.43 ? 1 : cue.x > w * 0.57 ? -1 : rnd() > 0.5 ? 1 : -1;
  const horizontal = Math.min(w * 0.39, radius * 0.58);
  const source = { x: cue.x + side * horizontal * (0.75 + rnd() * 0.25), y: -4 };
  grow([source, cue], 0, 0, contact);

  // On contact two secondary currents skirt the fan, leaving its centre dark.
  // The slight offset makes the far channel trail the nearer one.
  const sides = tear || cue.tier >= 3 ? [-side, side] : cue.tier === 2 ? [-side] : [];
  sides.forEach((direction, i) => {
    const edge = w * (direction < 0 ? 0.085 : 0.915);
    const dx = edge - cue.x;
    const bend = cue.y + h * (rnd() * 0.14 - 0.08);
    const end = Math.min(0.82 * h, cue.y + h * (0.24 + 0.16 * rnd()));
    grow(
      [
        cue,
        { x: cue.x + dx * 0.53, y: bend },
        { x: edge - dx * 0.12, y: bend + (end - bend) * 0.34 },
        { x: edge, y: end },
      ],
      1,
      contact + i * 0.038,
      0.32 + 0.064 * rnd(),
    );
  });
  return { bolts, source };
}

export function strike(target: HTMLCanvasElement, cue: SkyCue, level: number) {
  const w = target.clientWidth,
    h = target.clientHeight;
  if (!w || !h || level < 2 || !cue.impact) return;
  const pixels = level === 2 ? 620000 : level === 3 ? 1040000 : 1500000;
  const scale = Math.min(devicePixelRatio || 1, level === 2 ? 1 : 1.5, Math.sqrt(pixels / (w * h)));
  target.width = Math.round(w * scale);
  target.height = Math.round(h * scale);
  const ctx = target.getContext('2d');
  if (!ctx) return;
  ctx.scale(target.width / w, target.height / h);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const { bolts, source } = channels(cue, w, h, level);
  const radius = Math.min(w, h);
  const tear = cue.kind === 'tear';
  const strength = (tear ? 1.2 : 0.7 + cue.tier * 0.16) * Math.max(1, 0.8 / scale);
  const duration = Math.min(cue.duration, dischargeDuration(cue.tier));
  const interval = 1000 / (level === 2 ? 30 : level === 3 ? 40 : 50);

  // A small premade halo follows the leader and its return stroke. The canvas
  // never needs a per-frame shadow blur or an extra full-screen filter pass.
  const halo = document.createElement('canvas');
  halo.width = halo.height = 128;
  const light = halo.getContext('2d');
  if (light) {
    const glow = light.createRadialGradient(64, 64, 0, 64, 64, 64);
    glow.addColorStop(0, '#f4ffff');
    glow.addColorStop(0.14, '#b5deffb8');
    glow.addColorStop(0.44, '#75baff4a');
    glow.addColorStop(1, '#568be000');
    light.fillStyle = glow;
    light.fillRect(0, 0, 128, 128);
  }
  // Draw the pressure front in the existing bolt canvas. Scaling a small
  // cached profile avoids a separate full-window gradient compositing layer.
  const wave = tear ? document.createElement('canvas') : null;
  if (wave) {
    wave.width = wave.height = 256;
    const c = wave.getContext('2d');
    if (c) {
      const ring = c.createRadialGradient(128, 128, 0, 128, 128, 128);
      ring.addColorStop(0, '#b8dfff00');
      ring.addColorStop(0.64, '#b8dfff00');
      ring.addColorStop(0.83, '#b8dfff1f');
      ring.addColorStop(0.89, '#e4f4ff88');
      ring.addColorStop(0.91, '#8cc7ff36');
      ring.addColorStop(1, '#8cc7ff00');
      c.fillStyle = ring;
      c.fillRect(0, 0, 256, 256);
    }
  }
  const bloom = (p: Point, r: number, opacity: number) => {
    ctx.globalAlpha = opacity;
    ctx.drawImage(halo, p.x - r, p.y - r, 2 * r, 2 * r);
  };
  const stroke = (trace: Path2D, width: number, color: string) => {
    ctx.lineWidth = width * strength;
    ctx.strokeStyle = color;
    ctx.stroke(trace);
  };
  const draw = (t: number) => {
    const hot = ramp(contact - 0.04, peak, t);
    const tail = 1 - ramp(peak, 1, t);
    bloom(source, radius * 0.42, (0.31 + 0.37 * hot) * tail * tail);
    if (hot > 0) bloom(cue, radius * 0.57, 0.9 * hot * tail * tail);
    if (wave && t > contact) {
      const age = (t - contact) / (1 - contact);
      const width = Math.min(w * 0.96, h * 1.16) * (0.085 + 1.515 * (1 - (1 - age) ** 3));
      ctx.globalAlpha = ramp(0, 0.11, age) * (1 - age) ** 2;
      ctx.drawImage(wave, cue.x - width * 0.5, cue.y - width / 3, width, (width * 2) / 3);
      bloom(cue, radius * 0.84, hot * tail * tail * 0.8);
    }
    for (const arc of bolts) {
      if (t <= arc.start || t >= arc.fade) continue;
      const head = (t - arc.start) / arc.travel;
      const growing = head < 1 ? segment(arc.points, 0, head) : null;
      const trace = growing?.trace ?? arc.trace;
      const decay = 1 - ramp(Math.max(peak, arc.start + arc.travel), arc.fade, t);
      const main = arc.order === 0;
      if (arc.order >= 2) {
        ctx.globalAlpha = decay * (arc.order === 2 ? 0.86 : 0.62);
        if (arc.order === 2) stroke(trace, 3.8, '#78b9ff42');
        stroke(trace, arc.order === 2 ? 1.14 : 0.78, '#d1edff');
        continue;
      }
      const width = main ? 1 : 0.64;
      ctx.globalAlpha = decay * (main ? 0.6 + hot * 0.4 : 0.88);
      stroke(trace, 25 * width, '#599bfd18');
      stroke(trace, 11 * width, '#73bcff37');
      stroke(trace, 5 * width, '#80cbff82');
      stroke(trace, 2.15 * width, '#f3ffff');
      const heat = 1 - ramp(0.92, 1.16, head);
      if (heat > 0)
        bloom(
          growing?.tip ?? arc.points[arc.points.length - 1],
          radius * 0.11 * width,
          heat * (main ? 0.82 : 0.62),
        );
    }

    // A single travelling white-hot crest climbs back up the existing leader.
    // Do not regenerate any geometry or restart the exposure on later frames.
    const front = (t - contact) / (peak - contact);
    if (front > 0 && front < 1.35) {
      const back = segment(bolts[0].points, Math.max(0, 1 - front), Math.min(1, 1.35 - front));
      const shine = 1 - ramp(1, 1.35, front);
      bloom(back.tail, radius * 0.19, shine * 0.88);
      ctx.globalAlpha = shine;
      stroke(back.trace, 10, '#96dbff75');
      stroke(back.trace, 3.7, '#ffffff');
    }
  };

  const start = performance.now();
  let frame = 0,
    last = -1;
  const animate = (now: number) => {
    const elapsed = Math.max(0, now - start);
    const step = Math.floor(elapsed / interval);
    if (elapsed >= duration || step !== last) {
      ctx.clearRect(0, 0, w, h);
      if (elapsed >= duration) return;
      draw(elapsed / duration);
      last = step;
    }
    frame = requestAnimationFrame(animate);
  };
  animate(start);
  return {
    destroy() {
      cancelAnimationFrame(frame);
    },
  };
}

export function foilPieces(seed: number, level: number) {
  const rnd = stream(seed);
  const count = [0, 0, 12, 24, 40][level] ?? 0;
  return Array.from({ length: count }, (_, i) => {
    const direction = i % 2 ? 1 : -1;
    const size = 2 + rnd() * 6;
    return `--ox:${(rnd() - 0.5) * 120}px;--vx:${direction * (35 + rnd() * 217)}px;--vy:${-(26 + rnd() * 123)}px;--spin:${(rnd() - 0.5) * 875}deg;--size:${size}px;--delay:${rnd() * 45}ms`;
  });
}
