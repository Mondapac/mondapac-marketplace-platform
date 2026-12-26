import { describe, expect, it } from 'vitest';
import {
  attentionOf,
  initialsOf,
  percentOfBps,
  trendPoints,
  weekdaysOf,
} from './overview-model.ts';

const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const base = {
  sellerId: SELLER,
  access: 'approved',
  revisionWaiting: false,
  activeHolds: 0,
  healthBand: 'healthy' as const,
};

describe('attentionOf', () => {
  it('has nothing for a healthy seller with nothing waiting', () => {
    expect(attentionOf(base)).toEqual([]);
  });

  it('lists a suspension first, then a waiting decision, holds and health, each with its place', () => {
    const items = attentionOf({
      ...base,
      access: 'suspended',
      revisionWaiting: true,
      activeHolds: 2,
      healthBand: 'unhealthy',
    });
    expect(items.map((i) => i.id)).toEqual(['suspended', 'revision', 'holds', 'health']);
    expect(items.find((i) => i.id === 'holds')).toMatchObject({
      count: 2,
      href: `/sellers/${SELLER}?tab=money`,
    });
    expect(items.find((i) => i.id === 'revision')?.href).toBe(`/sellers/${SELLER}?tab=business`);
    expect(items.find((i) => i.id === 'health')).toMatchObject({
      tone: 'critical',
      href: '#seller-health',
    });
  });

  it('says nothing about holds or health the role cannot read', () => {
    expect(attentionOf({ ...base, activeHolds: null, healthBand: null })).toEqual([]);
  });

  it('marks an at-risk score as attention, not critical', () => {
    expect(attentionOf({ ...base, healthBand: 'at-risk' })[0]?.tone).toBe('attention');
  });
});

describe('trendPoints', () => {
  const day = (n: number, score: number | null) => ({
    day: `2026-11-${String(n).padStart(2, '0')}`,
    kind: score === null ? ('no-data' as const) : ('scored' as const),
    score,
  });

  it('needs two scored days', () => {
    expect(trendPoints([day(1, 70)])).toBeNull();
    expect(trendPoints([day(1, null), day(2, null)])).toBeNull();
  });

  it('draws only the scored days, from the first to the last score', () => {
    const t = trendPoints([day(1, 70), day(2, null), day(3, 50)])!;
    expect(t.first).toBe(70);
    expect(t.last).toBe(50);
    expect(t.line.split(' ')).toHaveLength(2);
  });

  it('keeps the last 30 days of a longer trend', () => {
    const many = Array.from({ length: 90 }, (_, i) => day((i % 28) + 1, 50));
    expect(trendPoints(many)!.line.split(' ')).toHaveLength(30);
  });
});

describe('small formatters', () => {
  it('names payout days and drops unknown codes', () => {
    expect(weekdaysOf(['MON', 'THU', 'XXX'], 'en-AU')).toEqual(['Mon', 'Thu']);
    expect(weekdaysOf(['MON', 'SUN'], 'fa')).toEqual(['دوشنبه', 'یکشنبه']);
  });
  it('makes avatar initials from two words', () => {
    expect(initialsOf('Cedar Lane Halal Meats')).toBe('CL');
    expect(initialsOf('  ')).toBe('?');
  });
  it('shows a rate without needless zeros', () => {
    expect(percentOfBps(800, 'en-AU')).toBe('8%');
    expect(percentOfBps(1250, 'en-AU')).toBe('12.5%');
  });
});
