import { describe, expect, it } from 'vitest';
import { checkText } from './content-filter';

describe('content filter (App Review 1.2)', () => {
  it('blocks slurs and direct harassment, including common disguises', () => {
    for (const t of ['you f4gg0t', 'F A G G O T', 'what a retard', 'n1gg3r', 'kys', 'k y s', 'just kill yourself', 'KILL YOURSELF!!', 'go hang yourself', 'faaaaggot']) {
      expect(checkText(t).ok, t).toBe(false);
    }
  });
  it('leaves ordinary words, swearing and music talk alone', () => {
    for (const t of ['This track is fire', 'damn this beat goes hard', 'Scunthorpe', 'spice up the hook', 'raccoon city', 'coonhound', 'flame retardant',
      'die-hard fans', 'killer verse', 'assassin', 'therapist', 'skyscraper', 'Kyson Rivers', 'she killed it', 'Niger', 'Nigeria', 'snigger', '', null]) {
      expect(checkText(t as string).ok, String(t)).toBe(true);
    }
  });
  it('says what to change', () => {
    const r = checkText('kys', 'Your bio');
    expect(r.ok ? '' : r.error).toMatch(/^Your bio includes language that isn’t allowed/);
  });
});
