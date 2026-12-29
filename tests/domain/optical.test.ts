import { describe, expect, it } from 'vitest';
import { inkCorrection, materialOf, opticalSize } from '../../src/lib/render/material';
import { simulated } from '../../src/lib/cards/templates';
import { checklist } from '../../src/lib/cards/manifest';

describe('optical recipe', () => {
  it('registers local ink corrections to the extracted matte, not the card number', () => {
    const mask =
      '/previews/nba-local/masks/b0ecda37badf7863b24e0194bc859e3e0c2b635c50660adaa71d47b82d19fae5.png';
    expect(inkCorrection(mask)?.keep).toContain('data:image/svg+xml,');
    expect(inkCorrection(mask)?.cut).toContain('data:image/svg+xml,');
    expect(inkCorrection(mask.replace('b0ecda37', 'a0ecda37'))).toBeUndefined();
    expect(inkCorrection()).toBeUndefined();
  });

  it('keeps the plating, embossing and photographic treatment independent', () => {
    const finish = (variant: string) =>
      materialOf({ id: 'base-refractor' + variant + ':16', material: 'refractor' });
    const gold = finish('-gold');
    const wave = finish('-gold-wave');
    expect(wave).toMatchObject({ gold: true, tint: gold.tint, kind: finish('-wave').kind });
    expect(wave.kind).not.toBe(gold.kind);
    expect(finish('-negative')).toMatchObject({ negative: true });
    expect(finish('').negative).toBeUndefined();
    expect(finish('-blue-wave')).toMatchObject({ tint: finish('-blue').tint, kind: wave.kind });
    expect(finish('-blue-wave').gold).toBeUndefined();
  });

  it('respects existing custom materials regardless of the original variant', () => {
    const custom = materialOf({ id: 'custom', material: 'chrome' });
    expect(
      materialOf({ id: 'base-refractor-gold-wave:16', material: 'prism', finish: custom }),
    ).toBe(custom);
  });

  it('keeps all 299 shared Base prints distinct across the two flagged pairs', () => {
    const faces = [...checklist()];
    const index = new Map(faces.map((entry) => [entry.id, entry]));
    const base = faces.filter((card) => card.id.startsWith('base:'));
    expect(base.length).toBe(299);
    for (const card of base) {
      const print = { ...card, frontUrl: '/synthetic.webp' };
      const render = (suffix: string) =>
        simulated(index.get('base-refractor' + suffix + ':' + card.number)!, print);
      expect(render('-gold-wave').finish).not.toEqual(render('-gold').finish);
      expect(render('-negative').finish).not.toEqual(render('').finish);
    }
  });

  it('budgets detail by displayed size and physical pixels on both orientations', () => {
    expect(opticalSize(180, 1.4, 2, 3)).toEqual({ w: 360, h: 504 });
    expect(opticalSize(1000, 1.4, 3, 4)).toEqual({ w: 1280, h: 1792 });
    expect(opticalSize(1400, 5 / 7, 3, 4)).toEqual({ w: 1792, h: 1280 });
    expect(opticalSize(720, 5 / 7, 3, 2).w).toBe(480);
  });
});
