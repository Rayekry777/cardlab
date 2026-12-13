import { clamp } from './tear';

export interface CardPose {
  x: number;
  y: number;
  z: number;
  rotation: number;
  scale: number;
  pitch?: number;
  yaw?: number;
}

/** Slot geometry for actual printed cards. Landscape and portrait cards have the same short edge. */
export function fanCardPose(
  index: number,
  count: number,
  width: number,
  height: number,
  cardWidth: number,
  ratios: number[] = [],
): CardPose {
  const total = Math.max(1, count);
  const middle = index - (total - 1) / 2;
  const sizes = Array.from({ length: total }, (_, i) => {
    const ratio = ratios[i] || 5 / 7;
    return { w: cardWidth * Math.max(1, ratio), h: cardWidth * Math.max(1, 1 / ratio) };
  });
  if (height > width * 1.15) {
    const columns = Math.min(2, total);
    const rows = Math.ceil(total / columns);
    const columnWidth = (width - 32) / columns;
    // Each revealed print has a 44px touch target below its lower edge.
    const toolbar = 44;
    const header = 64;
    const footer = 82;
    const rowGap = toolbar + 6;
    const maxHeight = Math.max(32, (height - header - footer) / rows - rowGap);
    const cells = sizes.map(({ w, h }, i) => {
      const rotation = columns === 1 ? 0 : (i % columns ? 1 : -1) * 2.5;
      const rad = Math.abs((rotation * Math.PI) / 180);
      const boxW = w * Math.cos(rad) + h * Math.sin(rad);
      const boxH = h * Math.cos(rad) + w * Math.sin(rad);
      const scale = Math.min(1, (columnWidth - 8) / boxW, maxHeight / boxH);
      return { rotation, scale, height: boxH * scale };
    });
    const rowHeight = Math.max(...cells.map((c) => c.height)) + rowGap;
    return {
      x: ((index % columns) - (columns - 1) / 2) * columnWidth,
      y:
        (header - footer - toolbar) / 2 +
        (Math.floor(index / columns) - (rows - 1) / 2) * rowHeight,
      z: 0,
      rotation: cells[index].rotation,
      scale: cells[index].scale,
    };
  }
  // The reference hand fills the tabletop. Fit the complete group, including the
  // rotated corners of horizontal cards, before computing each card's center.
  const stepAngle = 2.7;
  const widths = sizes.map(({ w, h }, i) => {
    const rad = Math.abs(((i - (total - 1) / 2) * stepAngle * Math.PI) / 180);
    return w * Math.cos(rad) + h * Math.sin(rad);
  });
  const gap = cardWidth * 0.115;
  const span = widths.reduce((sum, w) => sum + w, 0) + gap * (total - 1);
  const scale = Math.min(
    1.2,
    (width * 0.88) / span,
    (height * 0.49) / Math.max(...sizes.map((s) => s.h)),
  );
  const before = widths.slice(0, index).reduce((sum, w) => sum + w + gap, 0);
  return {
    x: (before + widths[index] / 2 - span / 2) * scale,
    y: -height * 0.025 + middle * middle * 5 * scale,
    z: 0,
    rotation: middle * stepAngle,
    scale,
  };
}

const smoothStep = (start: number, end: number, value: number): number => {
  const t = clamp((value - start) / (end - start), 0, 1);
  return t * t * (3 - 2 * t);
};

export interface ReleaseOrigin {
  x: number;
  y: number;
  rotation: number;
  packHeight: number;
}

export const orbitDuration = 1.16;
export const landingDuration = 0.24;
export const dealInterval = 0.055;
export function orbitBegins(count: number, packHeight: number): number {
  // Wait for the last card to clear the descending wrapper.
  return 0.105 * (packHeight / 420) + (count - 1) * 0.022;
}

/** Ballistic ejection, then the MIT reference's perspective orbit and fan interpolation. */
export function releasedCardPose(
  destination: CardPose,
  index: number,
  count: number,
  elapsed: number,
  width: number,
  height: number,
  origin: ReleaseOrigin = { x: 0, y: 25, rotation: 0, packHeight: 420 },
  landscape = false,
): CardPose {
  const delay = index * 0.022;
  const orbitStart = orbitBegins(count, origin.packHeight) + index * dealInterval;
  // A short wrapper on a laptop still needs room above the stack for the whole card.
  const rise = Math.min(origin.packHeight * 0.5, height * 0.234);
  const ejectTime = Math.max(0, elapsed - delay);
  const ascent = Math.min(1, ejectTime / 0.32);
  const ejectY = origin.y - rise * (1 - (1 - ascent) ** 2);
  // Landscape cards travel short-edge-first inside the wrapper and turn upright in flight.
  const startRotation = origin.rotation + (landscape ? -90 : 0);
  if (elapsed < orbitStart) {
    return {
      x: origin.x,
      y: ejectY,
      z: 4 - index * 1.75,
      rotation: startRotation,
      scale: 0.94 + 0.06 * smoothStep(0, 0.16, ejectTime),
    };
  }
  const u = clamp((elapsed - orbitStart) / orbitDuration, 0, 1);
  if (u === 1) {
    const contact = (elapsed - orbitStart - orbitDuration) / landingDuration;
    if (contact >= 1) return destination;
    // First contact, a small recoil around the short edge, then the card comes to rest.
    const recoil = Math.sin(Math.PI * contact) * (1 - contact) ** 2;
    return {
      ...destination,
      y: destination.y - 9 * recoil,
      z: destination.z + 24 * recoil,
      pitch: -6 * recoil,
      rotation: destination.rotation + (index % 2 ? 1 : -1) * 1.8 * recoil,
    };
  }
  const turn = 1 - (1 - u) ** 2;
  const blend = smoothStep(0.52, 1, u);
  const ring = smoothStep(0, 0.36, u) * (1 - blend);
  const slot = count - 1 - index;
  const startAngle = (-slot * 2 * Math.PI) / count;
  const endAngle = Math.PI / 2 - (slot - (count - 1) / 2) * 0.55;
  const angle = endAngle + (1 - turn) * (startAngle - endAngle + Math.PI * 2.5);
  const radius = Math.min(width * 0.255, (width - origin.packHeight * 0.5) * 0.42, 345);
  const depth = Math.min(width * 0.19, 175);
  const centerY = ejectY + (-height * 0.025 - ejectY) * smoothStep(0.03, 0.53, u);
  return {
    x: origin.x * (1 - blend) + destination.x * blend + Math.cos(angle) * radius * ring,
    y: centerY * (1 - blend) + destination.y * blend + Math.sin(angle) * radius * 0.14 * ring,
    z:
      destination.z * blend +
      (4 - index * 1.75) * (1 - blend) +
      Math.sin(angle) * depth * ring +
      38 * Math.sin(Math.PI * u),
    rotation:
      startRotation * (1 - smoothStep(0, 0.72, u)) +
      destination.rotation * blend -
      Math.cos(angle) * 8 * ring,
    pitch: (7 - Math.sin(angle) * 5) * ring,
    yaw: -Math.cos(angle) * 21 * ring,
    scale: 1 + (destination.scale - 1) * smoothStep(0, 0.7, u),
  };
}
