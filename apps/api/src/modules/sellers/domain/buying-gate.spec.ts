import { Temporal } from '@mondapac/shared-kernel';
import { buyingClosedReason, buyingClosesAt, type BuyingGateFacts } from './buying-gate';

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

describe('buyingClosedReason (ADR-0073 decision 3.1)', () => {
  it.each([
    ['a settled registered seller', facts(true), false, null],
    ['no period', null, true, 'no-answer'],
    ['no standing', facts(true, null), true, 'not-settled'],
    ['only "not checked"', facts(true, { settled: null, difference: null }), true, 'not-settled'],
    [
      'a first check that differs, inside its deadline',
      facts(true, { settled: null, difference: differsUntil(NOW.add({ hours: 1 })) }),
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
    expect(buyingClosedReason(given, NOW, topicOpen)).toBe(reason);
  });

  it('closes at the stored deadline, not a millisecond before', () => {
    const later = facts(true, { settled, difference: differsUntil(NOW.add({ milliseconds: 1 })) });
    const now = facts(true, { settled, difference: differsUntil(NOW) });
    expect(buyingClosedReason(later, NOW, false)).toBeNull();
    expect(buyingClosedReason(now, NOW, false)).toBe('difference-overdue');
  });

  it('names the deadline only of a seller that was settled before', () => {
    const difference = differsUntil(NOW.add({ hours: 5 }));
    expect(buyingClosesAt(facts(true, { settled, difference }))).toEqual(difference.deadline);
    expect(buyingClosesAt(facts(true, { settled: null, difference }))).toBeNull();
    expect(buyingClosesAt(facts(true))).toBeNull();
    expect(buyingClosesAt(null)).toBeNull();
  });
});
