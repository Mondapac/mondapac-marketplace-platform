import { Temporal } from '@mondapac/shared-kernel';
import { buyingClosedReason, registerDifferenceOf, type BuyingGateFacts } from './buying-gate';

const NOW = Temporal.Instant.from('2026-12-26T10:00:00Z');
const settled = { at: NOW.subtract({ hours: 100 }), by: 'register' } as const;
const differsUntil = (deadline: Temporal.Instant) => ({
  since: deadline.subtract({ hours: 336 }),
  deadline,
});
const facts = (
  registered: boolean,
  standing: BuyingGateFacts['standing'] = { settled, difference: null },
): BuyingGateFacts => ({ registered, standing });

const rules = (unregisteredMaySell: boolean, differenceCloses = false) => ({
  unregisteredMaySell,
  differenceCloses,
});

describe('buyingClosedReason (ADR-0073 decision 3.1)', () => {
  it.each([
    ['a settled registered seller', facts(true), false, null],
    ['no period', null, true, 'no-answer'],
    ['no standing', facts(true, null), true, 'not-settled'],
    ['only "not checked"', facts(true, { settled: null, difference: null }), true, 'not-settled'],
    [
      'an answer that differs and was never settled',
      facts(true, { settled: null, difference: differsUntil(NOW) }),
      true,
      'not-settled',
    ],
    ['not registered, topic closed', facts(false), false, 'not-registered'],
    ['not registered, topic open', facts(false), true, null],
    [
      'an unsettled answer before the closed topic',
      facts(false, { settled: null, difference: null }),
      false,
      'not-settled',
    ],
  ] as const)('%s', (_name, given, topicOpen, reason) => {
    expect(buyingClosedReason(given, NOW, rules(topicOpen))).toBe(reason);
  });

  it('never closes a settled seller for a later difference, however old, where it only warns', () => {
    const difference = differsUntil(NOW.subtract({ hours: 24 * 365 }));
    expect(buyingClosedReason(facts(true, { settled, difference }), NOW, rules(false))).toBeNull();
    expect(buyingClosedReason(facts(false, { settled, difference }), NOW, rules(true))).toBeNull();
    // Whether sellers without registration may sell is another question.
    expect(buyingClosedReason(facts(false, { settled, difference }), NOW, rules(false))).toBe(
      'not-registered',
    );
  });

  it('closes at the stored deadline where the Market says so, not a millisecond before', () => {
    const at = (deadline: Temporal.Instant) =>
      buyingClosedReason(
        facts(true, { settled, difference: differsUntil(deadline) }),
        NOW,
        rules(true, true),
      );
    expect(at(NOW.add({ milliseconds: 1 }))).toBeNull();
    expect(at(NOW)).toBe('difference-overdue');
  });
});

describe('registerDifferenceOf (ADR-0073 decision 3.8)', () => {
  it('names the stored deadline and says when it has passed', () => {
    const at = (deadline: Temporal.Instant) =>
      registerDifferenceOf(facts(true, { settled, difference: differsUntil(deadline) }), NOW);
    const later = NOW.add({ milliseconds: 1 });
    expect(at(later)).toEqual({ settleBy: later, overdue: false });
    expect(at(NOW)).toEqual({ settleBy: NOW, overdue: true });
  });

  it('is nothing without a difference', () => {
    for (const none of [null, facts(true), facts(true, null)]) {
      expect(registerDifferenceOf(none, NOW)).toBeNull();
    }
  });
});
