import { describe, expect, it } from 'vitest';
import { checklist } from '../../src/lib/cards/manifest';
import { withTemporarySides } from '../../src/lib/cards/temporary';
import { plate, simulated } from '../../src/lib/cards/templates';

const listed = new Map([...checklist()].map((card) => [card.id, card]));
const art = (url?: string) => decodeURIComponent(url ?? '');

describe('temporary print plates', () => {
  it('keeps missing variations distinct from an actual print', () => {
    const item = listed.get('base-card-image-variation:127')!;
    const card = withTemporarySides(item);
    expect(card.imageKind).toBe('record');
    expect(art(card.frontUrl)).toContain('异图待补');
    expect(art(card.backUrl)).toContain('卡背待补图');
    expect(card.layerUrl).toBeUndefined();
    const real = { ...item, frontUrl: '/front', backUrl: '/back' };
    expect(withTemporarySides(real)).toBe(real);
  });

  it('identifies missing autographs without modifying studio artwork', () => {
    const item = listed.get('topps-chrome-autographs:TCA-LBJ')!;
    const mock = simulated(item, {
      ...item,
      id: 'base:127',
      frontUrl: '/photo',
      inkMaskUrl: '/mask',
    });
    expect(art(mock.overlayUrl)).toContain('签名原图待补');
    expect(art(plate(18, 'Player', 'Series', 'A1', '#fff'))).not.toContain('待补');
  });

  it('balances the long name and preserves headroom for a landscape source', () => {
    const item = listed.get('voices:VS-3')!;
    const mock = simulated(item, {
      ...item,
      id: 'base:141',
      frontUrl: '/photo',
      inkMaskUrl: '/mask',
    });
    expect(mock.transform?.zoom).toBeLessThan(1);
    expect(mock.transform?.y).toBeGreaterThan(0);
    const reverse = art(withTemporarySides(mock).backUrl);
    expect(reverse).toContain('>SHAI</text>');
    expect(reverse).toContain('>GILGEOUS-ALEXANDER</text>');
  });
});
