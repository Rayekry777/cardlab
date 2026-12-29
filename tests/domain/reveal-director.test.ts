import { describe, expect, it } from 'vitest';
import {
  framing,
  launchTime,
  contactSeconds,
  impactInterval,
  RevealDirector,
  shots,
  weather,
} from '../../src/lib/experience/reveal-director';
const origin = { x: 176, y: 299 };

describe('first exposure of a print', () => {
  it('eases the wrapper and cards through one contact without a jump', () => {
    const contact = contactSeconds(0);
    expect(launchTime(0)).toBe(0);
    expect(launchTime(contact)).toBeGreaterThan(0);
    expect(launchTime(0.5)).toBeCloseTo(0.5 - contact);
    for (let i = 1; i <= 500; i++) {
      const delta = launchTime(i / 1000) - launchTime((i - 1) / 1000);
      expect(delta).toBeGreaterThanOrEqual(0);
      expect(delta).toBeLessThanOrEqual(0.001001);
    }
  });
  it.each([0, 200, 499, 500, 900])('two reveals %d ms apart have one current focus', (delay) => {
    const show = new RevealDirector(785);
    expect(show.tear(origin)).toMatchObject({ kind: 'tear', duration: 1400 });
    expect(show.first(0, 0, origin, 0)).toBeNull();
    expect(show.first(1, 2, origin, 100)).toMatchObject({ slot: 1, impact: true, duration: 1200 });
    expect(show.first(2, 3, origin, 100 + delay)).toMatchObject({
      slot: 2,
      impact: delay >= impactInterval,
      duration: 1800,
    });
    expect(show.first(1, 2, origin, 2000)).toBeNull();
    expect(show.first(5, 2, origin, 2001)?.impact).toBe(true);
  });
  it('does not postpone the next impact after a merged shot', () => {
    const show = new RevealDirector(42);
    expect([1, 2, 3].map((i) => show.first(i, i, origin, [0, 100, 540, 600][i])?.impact)).toEqual([
      true,
      false,
      true,
    ]);
  });
  it('shares anonymous cues across swapped editions', () => {
    const a = new RevealDirector(365),
      b = new RevealDirector(365);
    expect(a.first(2, 1, origin, 100)?.seed).toBe(b.first(2, 4, origin, 100)?.seed);
    expect(weather(365, 2)).not.toBe(weather(365, 3));
    expect(shots[4].duration).toBe(2500);
  });
  it.each([7 / 5, 5 / 7, 1, 2.2])('fits both axes for ratio %f', (ratio) => {
    for (const [w, h] of [
      [390, 844],
      [1440, 1050],
      [667, 375],
      [320, 520],
    ]) {
      const fit = framing(w, h, ratio);
      expect(fit.width / fit.height).toBeCloseTo(ratio);
      expect(fit.width).toBeLessThan(w);
      expect(fit.height).toBeLessThan(h - 180);
    }
  });
});
