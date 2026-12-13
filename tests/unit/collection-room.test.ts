import { describe, expect, it } from 'vitest';
import type { CollectionCard } from '../../src/lib/experience/types';
import { collectionResults } from '../../src/lib/ui/collection';

const cards: CollectionCard[] = [
  {
    id: 'base:1',
    name: 'LeBron James',
    team: 'Los Angeles Lakers',
    number: '1',
    subtitle: 'Base',
    material: 'chrome',
    group: 'base',
    owned: 0,
  },
  {
    id: 'base:25',
    name: 'Nikola Jokić',
    team: 'Denver Nuggets',
    number: '25',
    subtitle: 'Base',
    material: 'chrome',
    group: 'base',
    owned: 0,
  },
  {
    id: 'frozen:25',
    name: 'Nikola Jokić',
    team: 'Denver Nuggets',
    number: '25',
    subtitle: 'FrozenFractor',
    material: 'refractor',
    group: 'special',
    owned: 2,
    frontUrl: '/card.jpg',
  },
];

describe('NBA collection browsing', () => {
  it('keeps the entire checklist in order, including unowned editions without scans', () => {
    expect(collectionResults(cards, 'all', '')).toEqual(cards);
    expect(collectionResults(cards, 'base', '')).toEqual(cards.slice(0, 2));
  });
  it('matches accent-insensitive names with team, printed number or edition', () => {
    expect(collectionResults(cards, 'all', 'Jokic Denver #25')).toHaveLength(2);
    expect(collectionResults(cards, 'all', '#2')).toEqual([]);
    expect(collectionResults(cards, 'all', 'jokic frozen')).toEqual([cards[2]]);
    expect(collectionResults(cards, 'all', 'Jokic Lakers')).toEqual([]);
  });
  it('keeps a parallel distinct from its base and exposes pictured and owned filters', () => {
    for (const filter of ['images', 'owned', 'special'] as const)
      expect(collectionResults(cards, filter, '25')).toEqual([cards[2]]);
  });
  it('finds a back-only scan in pictured cards before its front is acquired', () => {
    const backOnly = { ...cards[0], backUrl: '/real-back.jpg' };
    expect(collectionResults([backOnly, cards[1]], 'images', '')).toEqual([backOnly]);
  });
});
