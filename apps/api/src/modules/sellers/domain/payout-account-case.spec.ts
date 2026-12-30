import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  payoutAccountStepOf,
  reviewMayHold,
  stopsNewSales,
  type PayoutAccountCase,
  type PayoutAccountRule,
  type PayoutAccountSituation,
} from './payout-account-case';
import { dueAfter } from './terms-request';

// A seller with paid orders and no payout account (lawyer's answer 8), in two zones.

const STOP: PayoutAccountRule = {
  whenMissing: 'stop-sales',
  stopDays: 30,
  reminderDays: 7,
  reviewDays: 60,
};
const REMIND: PayoutAccountRule = { ...STOP, whenMissing: 'remind-only' };
const OFF: PayoutAccountRule = { ...STOP, whenMissing: 'nothing' };

describe.each(['Australia/Brisbane', 'Pacific/Auckland'])('the step for a seller in %s', (zone) => {
  const PAID = Temporal.Instant.from('2027-01-01T00:00:00Z');
  const open = (change: Partial<PayoutAccountCase> = {}): PayoutAccountCase => ({
    id: 'c1' as Id<'SellerPayoutAccountCase'>,
    sellerId: 's1' as Id<'Seller'>,
    openedAt: PAID,
    dueAt: dueAfter(PAID, 30, zone),
    reviewAt: dueAfter(PAID, 60, zone),
    timeZone: zone,
    stops: true,
    checking: false,
    toldAt: PAID,
    remindedAt: null,
    stoppedNoticeAt: null,
    reviewNoticeAt: null,
    version: 1,
    ...change,
  });
  const step = (change: Partial<PayoutAccountSituation>) =>
    payoutAccountStepOf({
      rule: STOP,
      standing: 'missing',
      firstPaidAt: PAID,
      approved: true,
      open: null,
      timeZone: zone,
      now: PAID,
      ...change,
    });
  const DUE = open().dueAt;
  const REVIEW = dueAfter(PAID, 60, zone);
  const NONE = { kind: 'none' };

  it('counts the days from the first paid order, also when it is found hours later', () => {
    const now = PAID.add({ hours: 47 });
    expect(step({ now })).toEqual({
      kind: 'open',
      replaces: null,
      next: {
        ...{ openedAt: now, dueAt: DUE, reviewAt: REVIEW, timeZone: zone, stops: true },
        ...{ checking: false, toldAt: null, remindedAt: null, stoppedNoticeAt: null },
        ...{ reviewNoticeAt: null, version: 1 },
      },
    });
  });

  it('gives all the days from now to a seller found later than two days after it', () => {
    const now = PAID.add({ hours: 24 * 200 });
    expect(step({ now })).toMatchObject({
      kind: 'open',
      next: { dueAt: dueAfter(now, 30, zone), reviewAt: null },
    });
  });

  it('plans no review that could hold payouts from day 90 after the first paid order', () => {
    const at = (days: number) => {
      const planned = step({ now: PAID.add({ hours: 24 * days }) });
      return planned.kind === 'open' ? planned.next.reviewAt : undefined;
    };
    expect(at(20)).toEqual(dueAfter(PAID.add({ hours: 24 * 20 }), 60, zone));
    expect(at(40)).toBeNull();
    const end = dueAfter(PAID, 90, zone);
    expect(reviewMayHold(PAID, zone, end.subtract({ seconds: 1 }))).toBe(true);
    expect(reviewMayHold(PAID, zone, end)).toBe(false);
    // Stripe checked until day 90: the review does not start any more.
    expect(step({ open: open({ stoppedNoticeAt: DUE }), now: end })).toEqual(NONE);
    expect(step({ open: open({ stoppedNoticeAt: DUE, reviewAt: null }), now: REVIEW })).toEqual(
      NONE,
    );
  });

  it.each([
    ['the rule does nothing', { rule: OFF }],
    ['the account is there', { standing: 'present' }],
    ['no order was paid', { firstPaidAt: null }],
    ['the seller is not approved', { approved: false }],
  ] as const)('opens nothing, and closes what is open, when %s', (_why, change) => {
    expect(step(change)).toEqual(NONE);
    for (const now of [PAID, DUE, REVIEW]) {
      const request = open();
      expect(step({ ...change, open: request, now })).toEqual({ kind: 'close', open: request });
    }
  });

  it('writes to nobody whose account Stripe is checking', () => {
    expect(step({ standing: 'checking' })).toEqual(NONE);
  });

  it('stops nobody while Stripe checks the account, and goes on when it asks for more', () => {
    const paused = step({ open: open(), standing: 'checking', now: DUE });
    expect(paused).toMatchObject({ kind: 'change', notice: null, next: { checking: true } });
    if (paused.kind !== 'change') throw new Error('not changed');
    expect(stopsNewSales(paused.next, REVIEW)).toBe(false);
    expect(step({ open: paused.next, standing: 'checking', now: REVIEW })).toEqual(NONE);
    expect(step({ open: paused.next, now: REVIEW })).toMatchObject({
      kind: 'change',
      notice: null,
      next: { checking: false, dueAt: DUE },
    });
    // The seller knew of the stop, so it hears that sales stopped again.
    const known = { ...paused.next, stoppedNoticeAt: DUE };
    expect(step({ open: known, now: REVIEW })).toMatchObject({
      kind: 'change',
      notice: 'stopped',
      next: { checking: false },
    });
  });

  it('never stops a seller that was not told, and starts its days again after a week', () => {
    const untold = open({ toldAt: null });
    expect(stopsNewSales(untold, REVIEW)).toBe(false);
    expect(step({ open: untold, now: PAID.add({ hours: 167 }) })).toEqual(NONE);
    for (const now of [PAID.add({ hours: 168 }), REVIEW]) {
      expect(step({ open: untold, now })).toMatchObject({
        kind: 'open',
        replaces: untold,
        next: { dueAt: dueAfter(now, 30, zone), toldAt: null },
      });
    }
  });

  it('reminds, stops and asks for the review, each once', () => {
    const remindAt = DUE.toZonedDateTimeISO(zone).subtract({ days: 7 }).toInstant();
    expect(step({ open: open(), now: remindAt.subtract({ seconds: 1 }) })).toEqual(NONE);
    expect(step({ open: open(), now: remindAt })).toMatchObject({
      notice: 'reminder',
      next: { remindedAt: remindAt, version: 2 },
    });
    const reminded = open({ remindedAt: remindAt });
    expect(step({ open: reminded, now: DUE.subtract({ seconds: 1 }) })).toEqual(NONE);
    expect(stopsNewSales(reminded, DUE.subtract({ seconds: 1 }))).toBe(false);
    expect(stopsNewSales(reminded, DUE)).toBe(true);
    expect(step({ open: reminded, now: DUE })).toMatchObject({
      notice: 'stopped',
      next: { stoppedNoticeAt: DUE },
    });
    const stopped = open({ stoppedNoticeAt: DUE });
    expect(step({ open: stopped, now: REVIEW.subtract({ seconds: 1 }) })).toEqual(NONE);
    expect(step({ open: stopped, now: REVIEW })).toMatchObject({
      notice: 'review',
      next: { reviewNoticeAt: REVIEW },
    });
    expect(
      step({ open: open({ stoppedNoticeAt: DUE, reviewNoticeAt: REVIEW }), now: REVIEW }),
    ).toEqual(NONE);
  });

  it('only reminds where the rule stops nothing', () => {
    expect(step({ rule: REMIND })).toMatchObject({ kind: 'open', next: { stops: false } });
    const mild = open({ stops: false });
    for (const now of [DUE, REVIEW]) {
      expect(step({ rule: REMIND, open: mild, now })).toEqual(NONE);
      expect(stopsNewSales(mild, now)).toBe(false);
    }
  });

  it('gives a seller that was only reminded all its days when the rule gets stricter', () => {
    const mild = open({ stops: false });
    expect(step({ open: mild, now: REVIEW })).toMatchObject({
      kind: 'open',
      replaces: mild,
      next: { stops: true, dueAt: dueAfter(REVIEW, 30, zone) },
    });
  });

  it('opens the sales without a word when the rule gets milder', () => {
    expect(step({ rule: REMIND, open: open({ stoppedNoticeAt: DUE }), now: DUE })).toMatchObject({
      kind: 'change',
      notice: null,
      next: { stops: false },
    });
  });

  it('never moves a day the seller was told when the days of the rule change', () => {
    const rule = { ...STOP, stopDays: 90, reviewDays: 120 };
    expect(step({ rule, open: open(), now: PAID.add({ hours: 72 }) })).toEqual(NONE);
  });
});
