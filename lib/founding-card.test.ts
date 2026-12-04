import { describe, expect, it } from 'vitest';
import { cardLabels, lockedLabel } from './founding-card';

describe('Founding Believer card labels', () => {
  it('names the edition by how early the player was', () => {
    expect(cardLabels(1)).toEqual({ pill: 'GENESIS FOUNDER', title: 'FOUNDING BELIEVER' });
    expect(cardLabels(2).pill).toBe('FOUNDING EDITION');
    expect(cardLabels(10).pill).toBe('FOUNDING EDITION');
    expect(cardLabels(11)).toEqual({ pill: 'EARLY ACCESS', title: 'EARLY BELIEVER' });
    expect(cardLabels(50).pill).toBe('EARLY ACCESS');
    expect(cardLabels(51)).toEqual({ pill: 'FIRST WAVE', title: 'FIRST WAVE BACKER' });
  });
  it('locks the date in UTC, as the card prints it', () => {
    expect(lockedLabel('2026-12-03T23:59:00Z')).toBe('DEC 3, 2026');
    expect(lockedLabel('2027-01-01T00:00:00Z')).toBe('JAN 1, 2027');
  });
});
