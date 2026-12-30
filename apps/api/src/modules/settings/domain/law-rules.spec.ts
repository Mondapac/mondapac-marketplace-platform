import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  dayAfter,
  hasStarted,
  inForceAt,
  lastOf,
  LAW_RULE_NAMES,
  LAW_RULE_OPTIONS,
  LAW_RULES,
  lawRuleIssues,
  lawRuleReason,
  lawRuleValues,
  LONG_NOTICE_HOURS,
  notBefore,
  RISKY_NOTICE_HOURS,
  startIssue,
  startOfDay,
  type AnyLawRuleValues,
  type LawRuleOption,
  type LawRuleVersion,
} from './law-rules';

const at = (text: string) => Temporal.Instant.from(text);
const NOW = at('2026-12-27T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const version = (n: number, startsAt: string): LawRuleVersion => ({
  ...{ id: id<'LawRuleVersion'>(n), rule: 'tax-year', values: { startMonth: 7 } },
  ...{ startsAt: at(startsAt), followsId: null, reason: 'The law changed.' },
  ...{ scheduledAt: NOW, scheduledBy: id<'Account'>(1), cancelled: null },
});

describe('the law and tax rules', () => {
  it('lists every rule of the registry, in its order', () => {
    expect([...LAW_RULE_NAMES]).toEqual(Object.keys(LAW_RULES));
  });

  it('takes exactly the fields of the rule, whole and within their limits', () => {
    const limits = { requiredMinor: 8250, buyerDetailsMinor: 100000 };
    expect(lawRuleValues('invoice-limits', limits)).toEqual(limits);
    for (const [values, path, code] of [
      [null, 'values', 'type'],
      [[8250, 100000], 'values', 'type'],
      [{ ...limits, extra: 1 }, 'values', 'type'],
      [{ requiredMinor: 8250 }, 'values.buyerDetailsMinor', 'range'],
      [{ ...limits, requiredMinor: 82.5 }, 'values.requiredMinor', 'range'],
      [{ ...limits, requiredMinor: '8250' }, 'values.requiredMinor', 'range'],
      [{ ...limits, requiredMinor: -1 }, 'values.requiredMinor', 'range'],
      [{ requiredMinor: 100001, buyerDetailsMinor: 100000 }, 'values.buyerDetailsMinor', 'order'],
    ] as const) {
      expect(lawRuleIssues('invoice-limits', values)).toEqual([{ path, code }]);
      expect(lawRuleValues('invoice-limits', values)).toBeNull();
    }
    expect(lawRuleValues('tax-year', { startMonth: 13 })).toBeNull();
    expect(lawRuleValues('tax-status-evidence', { retentionDays: 1826 })).toBeNull();
  });

  it('takes one of the options of a choice, and nothing else', () => {
    const choices = LAW_RULE_NAMES.flatMap((rule) =>
      LAW_RULES[rule].fields.flatMap((field) => ('options' in field ? field.options : [])),
    );
    expect([...new Set(choices)].sort()).toEqual([...LAW_RULE_OPTIONS].sort());
    for (const taxableAmount of ['does-not-reduce', 'reduces'] as const) {
      expect(lawRuleValues('platform-discount-tax', { taxableAmount })).toEqual({ taxableAmount });
    }
    for (const taxableAmount of ['other', '', 0, null, undefined, ['reduces']]) {
      expect(lawRuleIssues('platform-discount-tax', { taxableAmount })).toEqual([
        { path: 'values.taxableAmount', code: 'value' },
      ]);
    }
    for (const commissionTax of ['on-top', 'included'] as const) {
      expect(lawRuleValues('commission-tax', { commissionTax })).toEqual({ commissionTax });
    }
    for (const returnedCommission of ['own-document', 'next-invoice'] as const) {
      const returned = { returnedCommission, maxWaitDays: 28 };
      expect(lawRuleValues('commission-returned', returned)).toEqual(returned);
    }
    for (const [values, path] of [
      [{ returnedCommission: 'on-top', maxWaitDays: 28 }, 'returnedCommission'],
      [{ returnedCommission: 'own-document', maxWaitDays: 6 }, 'maxWaitDays'],
      [{ returnedCommission: 'own-document', maxWaitDays: 91 }, 'maxWaitDays'],
    ] as const) {
      expect(lawRuleIssues('commission-returned', values)).toMatchObject([
        { path: `values.${path}` },
      ]);
    }
    // An option of another rule is none of this one's.
    expect(lawRuleValues('commission-tax', { commissionTax: 'reduces' })).toBeNull();
  });

  it('asks notice of a change that takes something away, or that orders keep', () => {
    const invoice = (requiredMinor: number, buyerDetailsMinor: number) =>
      LAW_RULES['invoice-limits'].noticeHours(
        { requiredMinor: 8250, buyerDetailsMinor: 100000 },
        { requiredMinor, buyerDetailsMinor },
      );
    expect(invoice(8000, 100000)).toBe(0);
    expect(invoice(8251, 100000)).toBe(RISKY_NOTICE_HOURS);
    expect(invoice(8000, 100001)).toBe(RISKY_NOTICE_HOURS);
    const evidence = (before: number | null, after: number) =>
      LAW_RULES['tax-status-evidence'].noticeHours(
        before === null ? null : { retentionDays: before },
        {
          retentionDays: after,
        },
      );
    expect(evidence(2000, 2500)).toBe(0);
    expect(evidence(2500, 2000)).toBe(LONG_NOTICE_HOURS);
    expect(evidence(null, 7305)).toBe(LONG_NOTICE_HOURS);
    expect(LAW_RULES['tax-year'].noticeHours({ startMonth: 7 }, { startMonth: 1 })).toBe(0);
    const discount = (before: AnyLawRuleValues | null, taxableAmount: LawRuleOption) =>
      LAW_RULES['platform-discount-tax'].noticeHours(before, { taxableAmount });
    expect(discount({ taxableAmount: 'does-not-reduce' }, 'reduces')).toBe(RISKY_NOTICE_HOURS);
    expect(discount({ taxableAmount: 'reduces' }, 'does-not-reduce')).toBe(RISKY_NOTICE_HOURS);
    expect(discount(null, 'reduces')).toBe(RISKY_NOTICE_HOURS);
    const commission = (before: AnyLawRuleValues | null, commissionTax: LawRuleOption) =>
      LAW_RULES['commission-tax'].noticeHours(before, { commissionTax });
    expect(commission({ commissionTax: 'on-top' }, 'included')).toBe(RISKY_NOTICE_HOURS);
    expect(commission({ commissionTax: 'included' }, 'on-top')).toBe(RISKY_NOTICE_HOURS);
    expect(commission(null, 'on-top')).toBe(RISKY_NOTICE_HOURS);
    const returned = { returnedCommission: 'own-document', maxWaitDays: 28 } as const;
    expect(
      LAW_RULES['commission-returned'].noticeHours(returned, { ...returned, maxWaitDays: 35 }),
    ).toBe(RISKY_NOTICE_HOURS);
  });

  it('waits only for a change that can close more sellers for buying', () => {
    const closes = (before: string, after: string) => {
      const of = (text: string) => {
        const [gate, difference] = text.split(' ') as LawRuleOption[];
        return { gate: gate!, difference: difference! };
      };
      return LAW_RULES['buying-gate'].noticeHours(of(before), of(after)) > 0;
    };
    expect(closes('off warn', 'on warn')).toBe(true);
    expect(closes('off close', 'on close')).toBe(true);
    expect(closes('on warn', 'on close')).toBe(true);
    // Off, the difference closes nobody: it waits together with the gate.
    expect(closes('off warn', 'off close')).toBe(false);
    expect(closes('on close', 'on warn')).toBe(false);
    expect(closes('on close', 'off close')).toBe(false);
  });

  it('takes the limits of consumers only when they fit together', () => {
    const night = { maxMessages: 2, perDays: 7, quietFrom: 1200, quietUntil: 540 };
    expect(lawRuleValues('marketing-mail', night)).toEqual(night);
    for (const [rule, values, field, code] of [
      ['was-price', { windowDays: 30, minDaysAtPrice: 31 }, 'minDaysAtPrice', 'order'],
      ['was-price', { windowDays: 366, minDaysAtPrice: 28 }, 'windowDays', 'range'],
      ['marketing-mail', { ...night, quietUntil: 1200 }, 'quietUntil', 'order'],
      ['marketing-mail', { ...night, maxMessages: 3 }, 'maxMessages', 'range'],
      ['marketing-mail', { ...night, perDays: 31 }, 'perDays', 'range'],
      ['marketing-mail', { ...night, quietFrom: 1440 }, 'quietFrom', 'range'],
      ['points-notice', { days: 29 }, 'days', 'range'],
      ['plan-notice', { days: 13 }, 'days', 'range'],
    ] as const) {
      expect(lawRuleIssues(rule, values)).toEqual([{ path: `values.${field}`, code }]);
    }
  });

  it('asks 72 hours of a change that is worse for buyers', () => {
    const night = { maxMessages: 2, perDays: 7, quietFrom: 1200, quietUntil: 540 };
    const mail = (after: Partial<typeof night>, before: typeof night | null = night) =>
      LAW_RULES['marketing-mail'].noticeHours(before, { ...night, ...after });
    for (const stricter of [
      { maxMessages: 1 },
      { perDays: 14 },
      { quietFrom: 1140 },
      { quietUntil: 600 },
    ]) {
      expect(mail(stricter)).toBe(0);
    }
    for (const looser of [
      { perDays: 6 },
      { quietFrom: 1201 },
      { quietUntil: 539 },
      // Longer in all, and still less quiet after midnight.
      { quietFrom: 600, quietUntil: 1439 },
    ]) {
      expect(mail(looser)).toBe(RISKY_NOTICE_HOURS);
    }
    expect(mail({}, { ...night, maxMessages: 1 })).toBe(RISKY_NOTICE_HOURS);
    // A Market without the rule sends no marketing mail.
    expect(mail({}, null)).toBe(RISKY_NOTICE_HOURS);

    const was = (windowDays: number, minDaysAtPrice: number) =>
      LAW_RULES['was-price'].noticeHours(
        { windowDays: 90, minDaysAtPrice: 28 },
        { windowDays, minDaysAtPrice },
      );
    expect(was(90, 29)).toBe(0);
    expect([was(90, 27), was(89, 28), was(91, 28)]).toEqual(Array(3).fill(RISKY_NOTICE_HOURS));
    for (const rule of ['points-notice', 'plan-notice'] as const) {
      const notice = (before: number, after: number) =>
        LAW_RULES[rule].noticeHours({ days: before }, { days: after });
      expect([notice(60, 90), notice(60, 59)]).toEqual([0, RISKY_NOTICE_HOURS]);
    }
  });

  it('needs no notice for the costs of Mondapac`s own report, and no other option', () => {
    const rule = { courierInvoices: 'claimed', cardFees: 'not-claimed' } as const;
    expect(LAW_RULES['own-tax-costs'].noticeHours(rule, { ...rule, cardFees: 'claimed' })).toBe(0);
    expect(lawRuleIssues('own-tax-costs', rule)).toEqual([]);
    expect(lawRuleIssues('own-tax-costs', { ...rule, cardFees: 'included' })).toEqual([
      { path: 'values.cardFees', code: 'value' },
    ]);
    expect(lawRuleIssues('own-tax-costs', { cardFees: 'claimed' })).toHaveLength(1);
  });

  it('asks notice of every change of the seller`s warning, lower or higher', () => {
    const rule: AnyLawRuleValues = {
      ...{ thresholdMinor: 100, warnFromPercent: 80 },
      ...{ refunds: 'not-subtracted', projectionDays: 90 },
    };
    for (const before of [
      null,
      { ...rule, thresholdMinor: 10 },
      { ...rule, thresholdMinor: 101 },
    ]) {
      expect(LAW_RULES['seller-registration-warning'].noticeHours(before, rule)).toBe(
        RISKY_NOTICE_HOURS,
      );
    }
  });

  it('gives sellers without a payout account notice of a stronger step or fewer days only', () => {
    const rule: AnyLawRuleValues = {
      ...{ whenMissing: 'stop-sales', stopDays: 30, reminderDays: 7, reviewDays: 60 },
    };
    const notice = (before: AnyLawRuleValues | null, after: AnyLawRuleValues) =>
      LAW_RULES['seller-payout-account'].noticeHours(before, after);
    const off: AnyLawRuleValues = { ...rule, whenMissing: 'nothing' };
    const remind: AnyLawRuleValues = { ...rule, whenMissing: 'remind-only' };
    for (const [before, after] of [
      [null, remind],
      [off, remind],
      [remind, rule],
      [{ ...rule, stopDays: 45 }, rule],
      [{ ...rule, reviewDays: 89 }, rule],
    ] as const) {
      expect(notice(before, after)).toBe(RISKY_NOTICE_HOURS);
    }
    for (const [before, after] of [
      [null, off],
      [rule, remind],
      [remind, off],
      [rule, { ...rule, stopDays: 45, reminderDays: 1, reviewDays: 89 }],
    ] as const) {
      expect(notice(before, after)).toBe(0);
    }
    expect(lawRuleIssues('seller-payout-account', rule)).toEqual([]);
    for (const [change, field, code] of [
      [{ stopDays: 29 }, 'stopDays', 'range'],
      [{ reviewDays: 59 }, 'reviewDays', 'range'],
      [{ reviewDays: 90 }, 'reviewDays', 'range'],
      [{ stopDays: 60 }, 'reviewDays', 'order'],
    ] as const) {
      expect(lawRuleIssues('seller-payout-account', { ...rule, ...change })).toEqual([
        { path: `values.${field}`, code },
      ]);
    }
  });

  it('starts a day at its midnight in the Market`s zone, whatever the clock change', () => {
    expect(startOfDay('2027-07-01', 'Australia/Brisbane')).toEqual(at('2027-06-30T14:00:00Z'));
    // Beirut has no midnight on this day: its first moment counts.
    expect(startOfDay('2027-03-28', 'Asia/Beirut')).toEqual(at('2027-03-27T22:00:00Z'));
    for (const day of ['2027-02-30', '2027-7-1', '20270701', '', null, 5]) {
      expect(startOfDay(day, 'Australia/Brisbane')).toBeNull();
    }
    expect(dayAfter(NOW, 'Australia/Brisbane').toString()).toBe('2026-12-28');
    expect(dayAfter(NOW, 'America/New_York').toString()).toBe('2026-12-27');
  });

  it('refuses a start that has come, is a minute away, or is absurdly far', () => {
    expect(hasStarted(at('2026-12-27T00:01:00Z'), NOW)).toBe(true);
    expect(hasStarted(at('2026-12-27T00:01:01Z'), NOW)).toBe(false);
    expect(startIssue(NOW, NOW)).toBe('past');
    expect(startIssue(at('2027-07-01T00:00:00Z'), NOW)).toBeNull();
    expect(startIssue(at('2036-12-27T00:00:01Z'), NOW)).toBe('range');
  });

  it('starts a change after its notice and after the change it follows', () => {
    expect(notBefore(0, null, NOW)).toEqual(NOW);
    expect(notBefore(72, null, NOW)).toEqual(at('2026-12-30T00:01:00Z'));
    const later = version(1, '2027-01-10T00:00:00Z');
    expect(notBefore(72, later, NOW)).toEqual(at('2027-01-10T00:01:00Z'));
    expect(notBefore(72, version(1, '2026-12-28T00:00:00Z'), NOW)).toEqual(
      at('2026-12-30T00:01:00Z'),
    );
  });

  it('finds the version in force from the very moment of its start', () => {
    const [first, second] = [
      version(1, '2026-12-01T00:00:00Z'),
      version(2, '2027-01-01T00:00:00Z'),
    ];
    const live = [second, first];
    expect(lastOf(live)).toBe(second);
    expect(inForceAt(live, at('2026-11-30T23:59:59Z'))).toBeNull();
    expect(inForceAt(live, at('2026-12-31T23:59:59Z'))).toBe(first);
    expect(inForceAt(live, second.startsAt)).toBe(second);
  });

  it('wants a reason of 10 to 500 characters without control characters', () => {
    expect(lawRuleReason('  The law changed.\nSee the notice.  ')).toBe(
      'The law changed.\nSee the notice.',
    );
    for (const bad of ['too short', 'x'.repeat(501), 'The law\u0000 changed.', null, 5]) {
      expect(lawRuleReason(bad)).toBeNull();
    }
    // Counted in characters, as the database does.
    expect(lawRuleReason('\u{1F9FE}'.repeat(500))).toHaveLength(1000);
  });
});
