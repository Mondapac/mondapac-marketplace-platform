import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import type { Payout } from './payout';

// The nightly comparison of our books with Stripe (accounting 1.3; docs/design/domain/
// commission-payouts.md 4.9a). payments compares every movement of the Stripe balance with orders,
// refunds, transfers, fees and disputes; this module keeps what was found, compares its own payouts with
// payments' transfers, alerts an admin and holds the payouts of a seller whose transfer differs. A
// difference is never corrected here. Pure rules: when a day is due, and what a payout should say.
//
// Accounting 1.4 adds the checks of our own books against each other (4.9b). They read a whole book,
// so they have no days to catch up with: the last night's answer is the answer.

/** Compared with Stripe, one day at a time. */
export const STRIPE_CHECKS = [
  'seller-transfers',
  'buyer-payments',
  'refunds',
  'stripe-fees',
  'disputes',
] as const;
/** Two books of ours, whole, once a night. `ours` is the book named first, `stripe` the other. */
export const BOOK_CHECKS = ['seller-ledger', 'store-credit', 'commission-rewards'] as const;
export const MONEY_CHECKS = [...STRIPE_CHECKS, ...BOOK_CHECKS] as const;
export type StripeCheckName = (typeof STRIPE_CHECKS)[number];
export type BookCheckName = (typeof BOOK_CHECKS)[number];
export type MoneyCheckName = (typeof MONEY_CHECKS)[number];

export const isBookCheck = (check: MoneyCheckName): check is BookCheckName =>
  (BOOK_CHECKS as readonly string[]).includes(check);

/** The kinds that compare one of our rows with Stripe (payments tells them). */
export const STRIPE_KINDS = [
  'only-at-stripe',
  'only-here',
  'amount',
  'currency',
  'state',
  'account',
  'reversed',
  'market',
  'reference',
  'unreadable',
] as const;
/** The kinds that compare a payout with payments' transfer; for them that side is "Stripe". */
export const PAYOUT_KINDS = ['payout-state', 'payout-amount', 'payout-reversed'] as const;
/** The kinds of the book checks: which two figures do not agree. */
export const BOOK_KINDS = [
  // seller-ledger: the seller ledger, the payouts and the journal of payout money.
  'order-paid',
  'journal-payable',
  'journal-transit',
  'journal-cash',
  // store-credit: a customer's balance and the credit book behind it.
  'credit-postings',
  'credit-lots',
  'credit-held',
  'credit-holds-account',
  'credit-journal',
  // commission-rewards: what a reward has given and its entries.
  'reward-entries',
] as const;
export type BookDifferenceKind = (typeof BOOK_KINDS)[number];
export const MONEY_DIFFERENCE_KINDS = [...STRIPE_KINDS, ...PAYOUT_KINDS, ...BOOK_KINDS] as const;
export type MoneyDifferenceKind = (typeof MONEY_DIFFERENCE_KINDS)[number];

export const isPayoutKind = (kind: MoneyDifferenceKind): boolean =>
  (PAYOUT_KINDS as readonly string[]).includes(kind);

/** What a difference with Stripe is about; a book check has subjects of its own. */
export const STRIPE_SUBJECTS = [
  'order',
  'refund',
  'payout',
  'fee',
  'dispute',
  'stripe-object',
] as const;
export type MoneySubjectType =
  | (typeof STRIPE_SUBJECTS)[number]
  | 'seller-order'
  | 'wallet-account'
  | 'wallet-journal'
  | 'commission-reward';

/** Why an admin closed a difference. Closing corrects nothing: it says that the cause is known. */
export const CLOSE_REASONS = [
  'books-corrected',
  'stripe-corrected',
  'money-recovered',
  'expected',
  'test-data',
] as const;
export type MoneyCloseReason = (typeof CLOSE_REASONS)[number];

/** Why a check of a day has no answer. */
export type NotRunReason =
  | 'no-key'
  | 'live-mode'
  | 'provider-unavailable'
  | 'books-unavailable'
  | 'too-many'
  | 'out-of-time';

/** Reasons that every other day has too. */
export const stopsTheNight = (reason: NotRunReason): boolean =>
  reason === 'no-key' || reason === 'live-mode';
/**
 * Stripe is taken to be down when it was silent on this many days one after the other. One silent day
 * may be the day's own fault, and must not keep the older ones from being compared.
 */
export const SILENT_DAYS = 2;

export interface MoneySide {
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly state: string | null;
}

/** A difference as it was found, before it is stored. */
export interface FoundDifference {
  readonly check: MoneyCheckName;
  readonly kind: MoneyDifferenceKind;
  readonly subjectType: MoneySubjectType;
  readonly subjectRef: string;
  readonly providerRef: string | null;
  /** The sellers whose payouts it holds: from our rows only. */
  readonly sellerIds: readonly Id<'Seller'>[];
  readonly orderId: string | null;
  readonly ours: MoneySide | null;
  readonly stripe: MoneySide | null;
}

/** A stored difference; what was found on it never changes. */
export interface StoredDifference extends FoundDifference {
  readonly id: Id<'MoneyDifference'>;
  readonly lastDay: Temporal.PlainDate;
  readonly lastFoundAt: Temporal.Instant;
  readonly goneAt: Temporal.Instant | null;
  readonly closedAt: Temporal.Instant | null;
}

const sideKey = (side: MoneySide | null): string =>
  side === null ? '-' : `${side.amountMinor}/${side.currency}/${side.state ?? '-'}`;

/** What a difference is about: one live row at a time. */
export const subjectKey = (difference: FoundDifference): string =>
  [
    difference.check,
    difference.subjectType,
    difference.subjectRef,
    difference.kind,
    difference.providerRef ?? '-',
  ].join('|');

/** The difference with its values: the same one found again is the same row. */
export const valuesKey = (difference: FoundDifference): string =>
  [subjectKey(difference), sideKey(difference.ours), sideKey(difference.stripe)].join('|');

// ---------------------------------------------------------------------------------------------
// When a day is due

/** The checks of a night begin at this hour in the Market's zone: the day before has ended by then. */
export const NIGHT_HOUR = 3;
/** The newest days are looked at again every night: events and fees can arrive late. */
export const DAYS_AGAIN = 3;
/** How far back a day that has no answer is still asked for. */
export const DAYS_BACK = 31;

export interface Night {
  /** When this night's checks may begin. */
  readonly begins: Temporal.Instant;
  /** The last day that has ended. */
  readonly newestDay: Temporal.PlainDate;
}

/** The night `now` belongs to: the last time it was three o'clock in the Market. */
export function nightOf(now: Temporal.Instant, timeZone: string): Night {
  const local = now.toZonedDateTimeISO(timeZone);
  const beginsOn = (date: Temporal.PlainDate) =>
    date.toZonedDateTime({ timeZone, plainTime: new Temporal.PlainTime(NIGHT_HOUR) }).toInstant();
  const today = local.toPlainDate();
  const date =
    Temporal.Instant.compare(beginsOn(today), now) <= 0 ? today : today.subtract({ days: 1 });
  return { begins: beginsOn(date), newestDay: date.subtract({ days: 1 }) };
}

/** A local day as two instants: 23 or 25 hours when the clocks change. */
export const dayWindow = (day: Temporal.PlainDate, timeZone: string) => ({
  from: day.toZonedDateTime(timeZone).toInstant(),
  to: day.add({ days: 1 }).toZonedDateTime(timeZone).toInstant(),
});

/** When a check last had an answer for a day, by {@link coverageKey}. */
export type Coverage = ReadonlyMap<string, Temporal.Instant>;
export const coverageKey = (check: MoneyCheckName, day: Temporal.PlainDate): string =>
  `${check}|${day.toString()}`;

export interface DueDay {
  readonly day: Temporal.PlainDate;
  readonly checks: readonly StripeCheckName[];
}

/**
 * The days to compare now, the newest first: the newest ones until each has an answer of this night,
 * the older ones until they have one at all. A day no run ever covered (a crash, a scheduler that was
 * down) is due like one whose run failed.
 */
export function dueDays(night: Night, coverage: Coverage): readonly DueDay[] {
  const due: DueDay[] = [];
  for (let back = 0; back < DAYS_BACK; back += 1) {
    const day = night.newestDay.subtract({ days: back });
    const checks = STRIPE_CHECKS.filter((check) => {
      const answered = coverage.get(coverageKey(check, day));
      if (answered === undefined) return true;
      return back < DAYS_AGAIN && Temporal.Instant.compare(answered, night.begins) < 0;
    });
    if (checks.length > 0) due.push({ day, checks });
  }
  return due;
}

/** The book checks this night has no answer of yet. */
export const dueBooks = (night: Night, coverage: Coverage): readonly BookCheckName[] =>
  BOOK_CHECKS.filter((check) => {
    const answered = coverage.get(coverageKey(check, night.newestDay));
    return answered === undefined || Temporal.Instant.compare(answered, night.begins) < 0;
  });

/** How many days between a check's first one and those still asked for never got an answer. */
export function lostDays(
  check: StripeCheckName,
  night: Night,
  firstDay: Temporal.PlainDate,
  coverage: Coverage,
): number {
  const oldestAsked = night.newestDay.subtract({ days: DAYS_BACK - 1 });
  let lost = 0;
  for (let day = firstDay; Temporal.PlainDate.compare(day, oldestAsked) < 0;) {
    if (!coverage.has(coverageKey(check, day))) lost += 1;
    day = day.add({ days: 1 });
  }
  return lost;
}

// ---------------------------------------------------------------------------------------------
// A payout against payments' transfer

/** payments' stored transfer of a payout. */
export interface PayoutTransfer {
  readonly state: string;
  readonly transferExecutionId: string | null;
  readonly amountMinor: bigint | null;
  readonly currency: string | null;
  readonly reversedMinor: bigint;
}

/** What the journal has of a transfer that arrived after its payout was given up. */
export interface PostedLate {
  readonly transferExecutionId: string;
  readonly returned: bigint;
}

/** How long after its last change a payout on its way may still wait for the outcome. */
export const OUTCOME_WAIT = Temporal.Duration.from({ hours: 1 });

export interface PayoutJudgement {
  readonly differences: readonly FoundDifference[];
  /** The transfer (or a part of what Stripe took back) is missing in the journal and can be posted. */
  readonly post: boolean;
}

const AGREES: PayoutJudgement = { differences: [], post: false };

/** A transfer payments made under a key that is no payout of ours; the seller is payments' own. */
export const withoutPayout = (
  instructionKey: string,
  sellerId: Id<'Seller'> | null,
  transfer: PayoutTransfer & { readonly amountMinor: bigint; readonly currency: string },
): FoundDifference => ({
  check: 'seller-transfers',
  kind: 'payout-state',
  subjectType: 'payout',
  subjectRef: instructionKey,
  providerRef: null,
  sellerIds: sellerId === null ? [] : [sellerId],
  orderId: null,
  ours: { amountMinor: 0n, currency: transfer.currency, state: 'none' },
  stripe: {
    amountMinor: transfer.amountMinor,
    currency: transfer.currency,
    state: transfer.state,
  },
});

/** `waiting`: the outcome may still arrive by itself. */
export function judgePayout(
  payout: Payout,
  transfer: PayoutTransfer,
  late: PostedLate | null,
  now: Temporal.Instant,
): PayoutJudgement | 'waiting' {
  const executed = transfer.state === 'executed';
  const tell = (
    kind: (typeof PAYOUT_KINDS)[number],
    ours: MoneySide,
    stripe: MoneySide,
  ): FoundDifference => ({
    check: 'seller-transfers',
    kind,
    subjectType: 'payout',
    subjectRef: payout.id,
    providerRef: null,
    sellerIds: [payout.sellerId],
    orderId: null,
    ours,
    stripe,
  });
  const ours: MoneySide = {
    amountMinor: payout.transfer,
    currency: payout.currency,
    state: payout.state,
  };
  const theirs: MoneySide = {
    amountMinor: transfer.amountMinor ?? 0n,
    currency: transfer.currency ?? payout.currency,
    state: transfer.state,
  };
  const wrongState = (post = false): PayoutJudgement => ({
    differences: [tell('payout-state', ours, theirs)],
    post,
  });
  const wrongReturn = (known: bigint, post = false): PayoutJudgement => ({
    differences: [
      tell(
        'payout-reversed',
        { amountMinor: known, currency: payout.currency, state: null },
        { amountMinor: transfer.reversedMinor, currency: theirs.currency, state: null },
      ),
    ],
    post,
  });
  const stillEarly = () =>
    Temporal.Instant.compare(payout.stateChangedAt.add(OUTCOME_WAIT), now) > 0;
  const sameMoney =
    transfer.amountMinor === payout.transfer && transfer.currency === payout.currency;

  if (!executed) {
    if (payout.state === 'paid') return wrongState();
    if (payout.state !== 'instructed') return AGREES;
    return stillEarly() ? 'waiting' : wrongState();
  }
  if (!sameMoney) return { differences: [tell('payout-amount', ours, theirs)], post: false };

  switch (payout.state) {
    case 'paid':
      if (payout.transferExecutionId !== transfer.transferExecutionId) return wrongState();
      return transfer.reversedMinor === 0n ? AGREES : wrongReturn(0n);
    case 'instructing':
    case 'instructed':
      return stillEarly() ? 'waiting' : wrongState();
    case 'not-sent':
      if (late === null) return wrongState(true);
      if (late.transferExecutionId !== transfer.transferExecutionId) return wrongState();
      return late.returned === transfer.reversedMinor
        ? AGREES
        : wrongReturn(late.returned, late.returned < transfer.reversedMinor);
    case 'failed':
      // All of it came back, as the payout says.
      return transfer.reversedMinor === payout.transfer ? AGREES : wrongState();
    default:
      return wrongState();
  }
}
