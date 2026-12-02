import { describe, expect, it } from 'vitest';
import { formatPct, pctTone, signTone } from './format';

describe('formatPct — a real change never shows as 0%', () => {
  it('formats ordinary changes with one decimal and a sign', () => {
    expect(formatPct(1.234)).toBe('+1.2%');
    expect(formatPct(-0.44)).toBe('-0.4%');
    expect(formatPct(12)).toBe('+12.0%');
  });
  it('shows exactly no change without a sign', () => {
    expect(formatPct(0)).toBe('0.0%');
    expect(formatPct(-0)).toBe('0.0%');
    expect(formatPct(NaN)).toBe('0.0%');
  });
  it('gives small changes more decimals instead of rounding them away', () => {
    expect(formatPct(-0.0126)).toBe('-0.01%');   // a $1.26 fee on a $10,000 portfolio
    expect(formatPct(0.04)).toBe('+0.04%');
    expect(formatPct(-0.001)).toBe('-<0.01%');
  });
  it('tones: flat when nothing moved', () => {
    expect(pctTone(0)).toBe('flat'); expect(pctTone(0.01)).toBe('up'); expect(pctTone(-0.01)).toBe('down');
    expect(signTone(0)).toBeUndefined(); expect(signTone(-1)).toBe('down');
  });
});
