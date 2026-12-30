import type { Id, Temporal } from '@mondapac/shared-kernel';
import { dueAfter, TOLD_WITHIN } from './terms-request';

// An approved seller with paid orders and no payout account (lawyer's answer 8, Seller terms section 3;
// rule `seller-payout-account`). Pure rules. What a seller was told never changes: not the day its new
// sales stop, and not the day a person reviews its case. `payments` knows the account and `ordering` the
// first paid order; this is only what follows from them. No money is held or released here.

/** The Seller terms promise to pay from this day after the first paid order, once the account is ready: no review holds payouts then. */
const PAID_FROM_DAYS = 90;
/** A seller that could not be told within this time is asked again, with all its days. */
const ASK_AGAIN_AFTER = { hours: 7 * 24 } as const;

/** What follows when the payout account is missing, and after how many days. */
export interface PayoutAccountRule {
  readonly whenMissing: 'nothing' | 'remind-only' | 'stop-sales';
  /** Days from the first paid order until new sales stop. */
  readonly stopDays: number;
  readonly reminderDays: number;
  /** Days from the first paid order until a person reviews the case; more than `stopDays`. */
  readonly reviewDays: number;
}

/**
 * `present`: Stripe can pay the seller, or can after a change of bank account. `checking`: the seller
 * gave everything and Stripe checks it. `missing`: the seller has something to do, or was refused.
 */
export const PAYOUT_ACCOUNT_STANDINGS = ['present', 'checking', 'missing'] as const;
export type PayoutAccountStanding = (typeof PAYOUT_ACCOUNT_STANDINGS)[number];

/** An open case: the seller has no payout account. */
export interface PayoutAccountCase {
  readonly id: Id<'SellerPayoutAccountCase'>;
  readonly sellerId: Id<'Seller'>;
  readonly openedAt: Temporal.Instant;
  /** The first moment after the last day to finish the account, in `timeZone`. */
  readonly dueAt: Temporal.Instant;
  /** When a person reviews the case; null: never, it would hold payouts longer than promised. */
  readonly reviewAt: Temporal.Instant | null;
  readonly timeZone: string;
  /** The seller was told that its new sales stop at `dueAt`. */
  readonly stops: boolean;
  /** Stripe is checking what the seller gave: nothing stops meanwhile. */
  readonly checking: boolean;
  /** When the first mail went out; null: nobody was told yet, so nothing can stop. */
  readonly toldAt: Temporal.Instant | null;
  readonly remindedAt: Temporal.Instant | null;
  readonly stoppedNoticeAt: Temporal.Instant | null;
  readonly reviewNoticeAt: Temporal.Instant | null;
  /** 1 when opened; each change adds one. */
  readonly version: number;
}

/** What the seller is told, each once per case; `stopped` again when sales stop again after a check by Stripe. */
export const PAYOUT_ACCOUNT_NOTICES = ['asked', 'reminder', 'stopped', 'review'] as const;
export type PayoutAccountNotice = (typeof PAYOUT_ACCOUNT_NOTICES)[number];

const reached = (at: Temporal.Instant, now: Temporal.Instant): boolean =>
  now.epochMilliseconds >= at.epochMilliseconds;

/** The days to finish the account are over. */
export const isPastDue = (
  { dueAt }: Pick<PayoutAccountCase, 'dueAt'>,
  now: Temporal.Instant,
): boolean => reached(dueAt, now);

/** New sales are stopped by this case where the rule in force stops them: never for a seller not told. */
export const stopsNewSales = (
  open: Pick<PayoutAccountCase, 'dueAt' | 'stops' | 'checking' | 'toldAt'>,
  now: Temporal.Instant,
): boolean => open.stops && !open.checking && open.toldAt !== null && isPastDue(open, now);

/** A review may still hold the payouts of a seller whose first paid order was paid then. */
export const reviewMayHold = (
  firstPaidAt: Temporal.Instant,
  timeZone: string,
  at: Temporal.Instant,
): boolean => !reached(dueAfter(firstPaidAt, PAID_FROM_DAYS, timeZone), at);

export type PayoutAccountStep =
  | { readonly kind: 'none' }
  | { readonly kind: 'close'; readonly open: PayoutAccountCase }
  /** Opens a case, in place of `replaces`. */
  | {
      readonly kind: 'open';
      readonly replaces: PayoutAccountCase | null;
      readonly next: Omit<PayoutAccountCase, 'id' | 'sellerId'>;
    }
  /** The same case, with what changed; `notice` is what the seller is told about it. */
  | {
      readonly kind: 'change';
      readonly next: PayoutAccountCase;
      readonly notice: Exclude<PayoutAccountNotice, 'asked'> | null;
    };

export interface PayoutAccountSituation {
  readonly rule: PayoutAccountRule;
  readonly standing: PayoutAccountStanding;
  /** When the seller's first paid order that was not cancelled was paid; null: it has none. */
  readonly firstPaidAt: Temporal.Instant | null;
  /** `identity` has the seller approved. */
  readonly approved: boolean;
  readonly open: PayoutAccountCase | null;
  readonly timeZone: string;
  readonly now: Temporal.Instant;
}

/**
 * The one thing to do for a seller now. The days count from the first paid order. A seller that is
 * found later than {@link TOLD_WITHIN} after it (the rule was switched on, or an account that worked
 * was lost) gets all its days from the opening of the case: nobody is stopped for days it knew nothing of.
 */
export function payoutAccountStepOf(situation: PayoutAccountSituation): PayoutAccountStep {
  const { rule, standing, firstPaidAt, approved, open, timeZone, now } = situation;
  if (
    rule.whenMissing === 'nothing' ||
    !approved ||
    firstPaidAt === null ||
    standing === 'present'
  ) {
    return open === null ? { kind: 'none' } : { kind: 'close', open };
  }
  const checking = standing === 'checking';
  const stops = rule.whenMissing === 'stop-sales';
  const untold =
    open !== null && open.toldAt === null && reached(open.openedAt.add(ASK_AGAIN_AFTER), now);
  // New sales stop only for a seller that was told so with all its days: a new case, not a change.
  if (open === null || (stops && !open.stops) || untold) {
    if (checking) return { kind: 'none' };
    const from = reached(firstPaidAt.add(TOLD_WITHIN), now) ? now : firstPaidAt;
    const reviewAt = dueAfter(from, rule.reviewDays, timeZone);
    return {
      kind: 'open',
      replaces: open,
      next: {
        openedAt: now,
        dueAt: dueAfter(from, rule.stopDays, timeZone),
        reviewAt: reviewMayHold(firstPaidAt, timeZone, reviewAt) ? reviewAt : null,
        timeZone,
        stops,
        checking: false,
        toldAt: null,
        remindedAt: null,
        stoppedNoticeAt: null,
        reviewNoticeAt: null,
        version: 1,
      },
    };
  }
  const next = { ...open, version: open.version + 1 };
  // The rule became milder: the sales go on, and nothing more is promised.
  if (open.stops && !stops) {
    return { kind: 'change', next: { ...next, stops: false }, notice: null };
  }
  if (open.checking !== checking) {
    const stopsAgain =
      open.checking && open.stoppedNoticeAt !== null && stopsNewSales({ ...open, checking }, now);
    return { kind: 'change', next: { ...next, checking }, notice: stopsAgain ? 'stopped' : null };
  }
  if (checking || open.toldAt === null) return { kind: 'none' };
  if (isPastDue(open, now)) {
    if (!open.stops) return { kind: 'none' };
    if (open.stoppedNoticeAt === null) {
      return { kind: 'change', next: { ...next, stoppedNoticeAt: now }, notice: 'stopped' };
    }
    return open.reviewNoticeAt === null &&
      open.reviewAt !== null &&
      reached(open.reviewAt, now) &&
      reviewMayHold(firstPaidAt, open.timeZone, now)
      ? { kind: 'change', next: { ...next, reviewNoticeAt: now }, notice: 'review' }
      : { kind: 'none' };
  }
  const remindAt = open.dueAt
    .toZonedDateTimeISO(open.timeZone)
    .subtract({ days: rule.reminderDays })
    .toInstant();
  return open.remindedAt === null && reached(remindAt, now)
    ? { kind: 'change', next: { ...next, remindedAt: now }, notice: 'reminder' }
    : { kind: 'none' };
}
