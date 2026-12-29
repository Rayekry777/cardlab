/** All motion is transient. No generator, store or edition state is owned here. */
export const impactInterval = 500;
export const contactFraction = 0.175;
export function dischargeDuration(tier: number) {
  return tier === 0 ? 1200 : Math.min(shots[tier].duration, 440 + tier * 165);
}
export function contactSeconds(tier: number) {
  return (contactFraction * dischargeDuration(tier)) / 1000;
}
/** Accelerate through contact, then preserve the speed of the ballistic path. */
export function launchTime(seconds: number) {
  const contact = contactSeconds(0);
  const ramp = 0.085;
  const t = Math.max(0, seconds - contact + ramp);
  return t < 2 * ramp ? (t * t) / (4 * ramp) : seconds - contact;
}
export const shots = [
  { duration: 0, distance: 0, decay: 0 },
  { duration: 600, distance: 1, decay: 70 },
  { duration: 1200, distance: 3, decay: 110 },
  { duration: 1800, distance: 4, decay: 140 },
  { duration: 2500, distance: 6, decay: 170 },
] as const;

export type Cue = {
  kind: 'tear' | 'reveal';
  id: number;
  slot: number;
  tier: number;
  x: number;
  y: number;
  seed: number;
  impact: boolean;
  duration: number;
};
type Point = { x: number; y: number };

/** A tiny repeatable visual variation, independent of the draw and its seed. */
export function weather(field: number, position: number): number {
  let x = (field + Math.imul(position + 1, 0x9e3779b9)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
  x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
  return (x ^ (x >>> 15)) >>> 0;
}

export class RevealDirector {
  private lastStrike = -Infinity;
  private played = new Set<number>();
  private sequence = 0;
  constructor(private readonly field: number) {}

  tear(point: Point): Cue {
    return {
      ...point,
      kind: 'tear',
      id: ++this.sequence,
      slot: -1,
      tier: 0,
      seed: this.field,
      duration: 1400,
      impact: true,
    };
  }

  first(slot: number, tier: number, point: Point, now: number): Cue | null {
    if (!shots[tier]?.duration || this.played.has(slot)) return null;
    this.played.add(slot);
    const impact = now - this.lastStrike >= impactInterval;
    // A merged hit must not extend the cooldown or enqueue a delayed flash.
    if (impact) this.lastStrike = now;
    return {
      ...point,
      kind: 'reveal',
      id: ++this.sequence,
      slot,
      tier,
      seed: weather(this.field, slot),
      impact,
      duration: shots[tier].duration,
    };
  }
}

/** Limit both axes independently. The serial and controls are outside the art. */
export function framing(width: number, height: number, ratio: number) {
  const narrow = width < 640;
  const availableHeight = Math.max(48, height - (narrow ? 260 : 220));
  const availableWidth = width * (narrow ? 0.83 : 0.66);
  const w = Math.min(availableWidth, availableHeight * ratio, 740, 620 * ratio);
  return { width: w, height: w / ratio };
}

/** Move only the backdrop and shadows. Card and button hit targets stay put. */
export function shake(root: HTMLElement, cue: Cue, touch: boolean) {
  const distance = (cue.kind === 'tear' ? 6 : shots[cue.tier].distance) * (touch ? 0.5 : 1);
  const duration = cue.kind === 'tear' ? 205 : shots[cue.tier].decay;
  return Array.from(root.querySelectorAll('.storm-sky, .table-shadows'), (layer) =>
    layer.animate(
      [
        { translate: '0 0' },
        { translate: distance + 'px ' + -distance * 0.68 + 'px' },
        { translate: -distance * 0.72 + 'px ' + distance * 0.38 + 'px' },
        { translate: distance * 0.29 + 'px ' + distance * 0.12 + 'px' },
        { translate: '0 0' },
      ],
      {
        duration,
        delay: Math.max(0, contactSeconds(cue.tier) * 1000 - duration * 0.16),
        easing: 'ease-out',
      },
    ),
  );
}

/** Measure the actual visible print, independently of tilt, flip and parent scaling. */
export function observePrint(wrapper: HTMLElement, update: (ratio: number) => void) {
  const button = wrapper.querySelector('.holo-card');
  if (!button) return;
  const observer = new ResizeObserver(
    ([
      {
        contentRect: { width, height },
      },
    ]) => {
      if (width && height) update(width / height);
    },
  );
  observer.observe(button);
  return { destroy: () => observer.disconnect() };
}
