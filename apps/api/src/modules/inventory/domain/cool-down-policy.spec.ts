import { Temporal } from '@mondapac/shared-kernel';
import { CoolDownPolicy, isAbandoned, type EndedHold } from './cool-down-policy';

const NOW = Temporal.Instant.from('2026-11-30T12:00:00Z');

// Fixtures: AU (3 in 24 h) and ZZ (2 in 12 h).
describe.each([
  ['AU', { count: 3, hours: 24 }],
  ['ZZ', { count: 2, hours: 12 }],
] as const)('CoolDownPolicy in market %s', (_code, market) => {
  const ago = (minutes: number): EndedHold => ({
    status: 'expired',
    cause: null,
    at: NOW.subtract({ minutes }),
  });
  const cooling = (history: readonly EndedHold[], now = NOW) =>
    CoolDownPolicy.coolingDown({ history, now, ...market });
  const runOf = (n: number, startMinutesAgo: number, stepMinutes = 30) =>
    Array.from({ length: n }, (_, i) => ago(startMinutesAgo - i * stepMinutes));

  it('starts at the count-th abandonment within the window', () => {
    expect(cooling(runOf(market.count - 1, 120))).toBe(false);
    expect(cooling(runOf(market.count, 120))).toBe(true);
  });

  it('lasts the window from the last abandonment, then ends', () => {
    const run = runOf(market.count, 120);
    const last = run[run.length - 1]!.at;
    expect(cooling(run, last.add({ hours: market.hours }).subtract({ seconds: 1 }))).toBe(true);
    expect(cooling(run, last.add({ hours: market.hours }))).toBe(false);
  });

  it('does not join abandonments further apart than the window', () => {
    const spread = runOf(market.count, market.hours * 60 * 2, market.hours * 60 + 1);
    expect(cooling(spread)).toBe(false);
  });

  it('counts expiries, own releases and superseded holds, not declines or platform cancels', () => {
    const released = (cause: EndedHold['cause']): EndedHold => ({
      status: 'released',
      cause,
      at: NOW.subtract({ minutes: 10 }),
    });
    expect(isAbandoned(ago(1))).toBe(true);
    expect(isAbandoned(released('customer'))).toBe(true);
    expect(isAbandoned(released('superseded'))).toBe(true);
    expect(isAbandoned(released('payment-failed'))).toBe(false);
    expect(isAbandoned(released('cancelled'))).toBe(false);
    expect(isAbandoned(released('offer-moved'))).toBe(false);
    expect(cooling(Array.from({ length: market.count }, () => released('payment-failed')))).toBe(
      false,
    );
  });

  it('is order-independent', () => {
    expect(cooling([...runOf(market.count, 120)].reverse())).toBe(true);
  });
});
