import { describe, expect, it, vi } from 'vitest';
import { SpringValue, stepSprings } from '../../src/lib/experience/spring';
import { TearGeometry } from '../../src/lib/experience/tear';
import { fanCardPose, releasedCardPose } from '../../src/lib/experience/layout';

describe('committed card presentation layout', () => {
  it.each([
    [1280, 720, 5, 243],
    [390, 844, 5, 243],
    [320, 568, 4, 194],
    [844, 390, 1, 133],
  ])('keeps %i × %i formations within the stage', (width, height, count, cardWidth) => {
    for (let index = 0; index < count; index++) {
      const pose = fanCardPose(index, count, width, height, cardWidth);
      const radians = (Math.abs(pose.rotation) * Math.PI) / 180;
      const halfWidth =
        (cardWidth * pose.scale * (Math.cos(radians) + Math.sin(radians) * 1.4)) / 2;
      const halfHeight =
        (cardWidth * pose.scale * (Math.cos(radians) * 1.4 + Math.sin(radians))) / 2;
      expect(Math.abs(pose.x) + halfWidth).toBeLessThan(width / 2);
      expect(Math.abs(pose.y) + halfHeight).toBeLessThan(height / 2);
      expect(Object.values(pose).every(Number.isFinite)).toBe(true);
    }
  });

  it('settles every orbit onto its original slot without mutating that destination', () => {
    for (let index = 0; index < 5; index++) {
      const destination = Object.freeze(fanCardPose(index, 5, 1280, 720, 243));
      const original = { ...destination };
      for (const elapsed of [0, 0.1, 0.5, 1, 2]) {
        const pose = releasedCardPose(destination, index, 5, elapsed, 1280, 720);
        expect(Object.values(pose).every(Number.isFinite)).toBe(true);
      }
      expect(releasedCardPose(destination, index, 5, 2, 1280, 720)).toEqual(original);
      expect(destination).toEqual(original);
    }
  });

  it.each([
    [1024, 704],
    [390, 844],
    [844, 390],
    [320, 568],
  ])(
    'keeps the whole sleeve in view at the top of the throw on a %i × %i table',
    (width, height) => {
      const packHeight = Math.min(420, height * 0.59, width * 1.1);
      const cardWidth = packHeight * 0.6125 * 0.84;
      const perspective = 1400;
      let nearest = 0;
      let farthest = 0;
      for (let index = 0; index < 4; index++) {
        const slot = fanCardPose(3 - index, 4, width, height, cardWidth);
        for (let frame = 0; frame < 100; frame++) {
          const pose = releasedCardPose(slot, index, 4, frame / 60, width, height, {
            x: 0,
            y: 0,
            rotation: 0,
            packHeight,
          });
          const roll = Math.abs((pose.rotation * Math.PI) / 180);
          const halfHeight = ((Math.cos(roll) * 1.4 + Math.sin(roll)) * cardWidth * pose.scale) / 2;
          // Matches .card-fan's 40% vertical perspective origin.
          const top =
            height * 0.4 +
            ((height * 0.1 + pose.y - halfHeight) * perspective) / (perspective - pose.z);
          expect(top).toBeGreaterThan(0);
          nearest = Math.max(nearest, pose.z);
          farthest = Math.min(farthest, pose.z);
        }
      }
      expect(nearest - farthest).toBeGreaterThan(55);
    },
  );

  it('fits a four-card hand with a real landscape print across the desktop table', () => {
    const ratios = [5 / 7, 7 / 5, 5 / 7, 5 / 7];
    const width = 1440,
      shortEdge = 243;
    const bounds = ratios.map((ratio, i) => {
      const p = fanCardPose(i, 4, width, 900, shortEdge, ratios);
      const angle = (Math.abs(p.rotation) * Math.PI) / 180;
      const base = shortEdge * Math.max(1, ratio);
      const half = (p.scale * (base * Math.cos(angle) + (base / ratio) * Math.sin(angle))) / 2;
      return [p.x - half, p.x + half];
    });
    expect(bounds[0][0]).toBeGreaterThan(-width / 2);
    expect(bounds[3][1]).toBeLessThan(width / 2);
    expect(bounds[3][1] - bounds[0][0]).toBeGreaterThan(width * 0.86);
    for (let i = 1; i < bounds.length; i++) expect(bounds[i][0]).toBeGreaterThan(bounds[i - 1][1]);
    const slot = fanCardPose(1, 4, width, 900, shortEdge, ratios);
    expect(releasedCardPose(slot, 1, 4, 0, width, 900, undefined, true).rotation).toBe(-90);
    expect(releasedCardPose(slot, 1, 4, 2, width, 900, undefined, true)).toEqual(slot);
  });

  it.each([
    [390, 844],
    [320, 568],
  ])(
    'leaves the inspection controls off the prints at %i × %i',
    (viewportWidth, viewportHeight) => {
      const width = Math.min(420, viewportHeight * 0.59, viewportWidth * 1.1) * 0.6125 * 0.84;
      const poses = Array.from({ length: 4 }, (_, index) =>
        fanCardPose(index, 4, viewportWidth, viewportHeight, width),
      );
      const halfHeight = (pose: (typeof poses)[number]) => {
        const angle = (Math.abs(pose.rotation) * Math.PI) / 180;
        return (width * pose.scale * (1.4 * Math.cos(angle) + Math.sin(angle))) / 2;
      };
      for (let column = 0; column < 2; column++) {
        const top = poses[column];
        const bottom = poses[column + 2];
        expect(top.y + halfHeight(top) + 44).toBeLessThan(bottom.y - halfHeight(bottom));
        expect(bottom.y + halfHeight(bottom) + 44).toBeLessThan(viewportHeight / 2 - 72);
      }
    },
  );
});

describe('presentation physics', () => {
  it('converges to the same pose at 60 Hz and 120 Hz after an impulse', () => {
    const at60 = new SpringValue(0, 0.45, 0.24);
    const at120 = new SpringValue(0, 0.45, 0.24);
    for (const spring of [at60, at120]) {
      spring.to = 1;
      spring.v = 410;
    }
    for (let frame = 0; frame < 180; frame++) stepSprings([at60], 1 / 60);
    for (let frame = 0; frame < 360; frame++) stepSprings([at120], 1 / 120);
    expect(at60.x).toBeCloseTo(at120.x, 10);
    expect(at60.x).toBeCloseTo(1, 3);
    expect(at60.settled).toBe(true);
    expect(at120.settled).toBe(true);
  });

  it('bounds suspended-tab catch-up and ignores a backwards clock', () => {
    const suspended = new SpringValue(0, 0.1);
    const bounded = new SpringValue(0, 0.1);
    suspended.to = bounded.to = 1;
    stepSprings([suspended], 30);
    stepSprings([bounded], 0.05);
    expect(suspended.x).toBe(bounded.x);
    expect(suspended.v).toBe(bounded.v);
    const before = { x: suspended.x, v: suspended.v };
    stepSprings([suspended], -1);
    expect({ x: suspended.x, v: suspended.v }).toEqual(before);
    expect(Number.isFinite(suspended.x)).toBe(true);
  });
});

describe('directional tear geometry', () => {
  it.each([1, -1])(
    'produces bounded, valid seams for direction %i and both mesh densities',
    (direction) => {
      const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
      try {
        const geometry = new TearGeometry();
        for (const segments of [8, 12]) {
          for (const progress of [0, 0.25, 0.6, 1]) {
            const frame = geometry.frame(progress, direction, 248, segments, 3, 1.2);
            expect(frame.tipX).toBeCloseTo(direction === 1 ? progress * 100 : (1 - progress) * 100);
            expect(frame.tipY).toBeGreaterThanOrEqual(6);
            expect(frame.tipY).toBeLessThanOrEqual(24);
            expect(frame.slices).toHaveLength(segments);
            for (const clip of [
              frame.body,
              frame.bodyBack,
              frame.lip,
              frame.mouth,
              ...frame.slices.flatMap((slice) => [slice.clip, slice.liningClip, slice.lipClip]),
            ]) {
              expect(clip).toMatch(/^polygon\(/);
              expect(clip).not.toMatch(/NaN|Infinity|undefined/);
            }
            for (const slice of frame.slices) {
              expect(Number.isFinite(slice.shade)).toBe(true);
              expect(slice.shade).toBeGreaterThanOrEqual(0);
              expect(slice.shade).toBeLessThanOrEqual(0.5);
              expect(slice.transform).not.toMatch(/NaN|Infinity|undefined/);
            }
          }
        }
      } finally {
        random.mockRestore();
      }
    },
  );

  it.each([1, -1])(
    'steers only the uncut seam while preserving the already torn edge in direction %i',
    (direction) => {
      const geometry = new TearGeometry();
      const before = geometry.vertices.map((vertex) => vertex.y);
      geometry.steer(0.4, 0.5, direction);
      const pivot = (geometry.vertices.length - 1) / 2;
      const preserved =
        direction === 1 ? geometry.vertices.slice(0, pivot + 1) : geometry.vertices.slice(pivot);
      const beforePreserved = direction === 1 ? before.slice(0, pivot + 1) : before.slice(pivot);
      expect(preserved.map((vertex) => vertex.y)).toEqual(beforePreserved);
      expect(geometry.vertices.map((vertex) => vertex.y)).not.toEqual(before);
      expect(
        geometry.vertices.every(
          (vertex) => Number.isFinite(vertex.y) && vertex.y >= 6 && vertex.y <= 24,
        ),
      ).toBe(true);
    },
  );
});
