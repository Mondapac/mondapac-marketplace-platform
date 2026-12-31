import type { FeeCharge } from './fee-charge';
import type { ProviderTransfer, TransferState } from './transfer';

// The nightly comparison of our books with Stripe (accounting 1.3; docs/design/domain/payments.md
// 4.13). Pure rules over one object at Stripe and the row it belongs to, in both directions: either
// side may be missing. A difference is only ever told, never corrected. No card or buyer data and no
// Stripe account id is in here: ids of orders, refunds, payouts and Stripe objects, states and money.

export const MONEY_CHECKS = [
  'seller-transfers',
  'buyer-payments',
  'refunds',
  'stripe-fees',
  'disputes',
] as const;
export type MoneyCheckName = (typeof MONEY_CHECKS)[number];

export const MONEY_DIFFERENCE_KINDS = [
  /** Money moved at Stripe that no book of ours knows. */
  'only-at-stripe',
  /** Our books say money moved and Stripe does not know it. */
  'only-here',
  'amount',
  'currency',
  'state',
  /** The money went to another payout account than the one we stored. */
  'account',
  /** Stripe took back another part of a transfer than we stored. */
  'reversed',
  /** It is ours, but tagged for another Market. */
  'market',
  /** A second Stripe object for what we did once. */
  'reference',
  /** Stripe answered something we do not understand. */
  'unreadable',
] as const;
export type MoneyDifferenceKind = (typeof MONEY_DIFFERENCE_KINDS)[number];

/** `stripe-object`: nothing of ours matches it, so Stripe's own id names it. */
export type MoneySubjectType = 'order' | 'refund' | 'payout' | 'fee' | 'dispute' | 'stripe-object';

/** What one of the two books says. */
export interface MoneySide {
  readonly amountMinor: bigint;
  /** Upper-case ISO 4217. */
  readonly currency: string;
  readonly state: string | null;
}

export interface MoneyDifference {
  readonly check: MoneyCheckName;
  readonly kind: MoneyDifferenceKind;
  readonly subjectType: MoneySubjectType;
  /** Our id (a payout is named by its instruction key), or Stripe's for a `stripe-object`. */
  readonly subjectRef: string;
  /** The Stripe object; null when Stripe has none. */
  readonly providerRef: string | null;
  /** Known from our own rows only, never from what Stripe says; two when the accounts disagree. */
  readonly sellerIds: readonly string[];
  readonly orderId: string | null;
  readonly ours: MoneySide | null;
  readonly stripe: MoneySide | null;
}

/** The answer of one comparison; `waiting`: too early to judge, another pass decides. */
export type Judgement = readonly MoneyDifference[] | 'waiting';

/** The Market that compares, and which other Markets exist. */
export interface MarketTags {
  readonly own: string;
  isConfigured(marketId: string): boolean;
}

/** What Stripe says of one captured card payment. */
export interface StripeChargeFact {
  readonly id: string;
  readonly paymentIntentId: string | null;
  readonly marketTag: string | null;
  readonly capturedMinor: bigint;
  readonly currency: string;
}

export interface StripeRefundFact {
  readonly id: string;
  readonly state: 'pending' | 'succeeded' | 'failed';
  /** `metadata.refund_id`: only used to find our row. */
  readonly refundTag: string | null;
  readonly marketTag: string | null;
  readonly amountMinor: bigint;
  readonly currency: string;
}

export interface StripeTransferFact extends ProviderTransfer {
  readonly marketId: string | null;
  readonly amountReversedMinor: bigint;
}

/** The money of one dispute, summed over the balance movements Stripe lists on it. */
export interface StripeDisputeFact {
  readonly id: string;
  readonly marketTag: string | null;
  /** The disputed amount, in the currency of the payment. */
  readonly amountMinor: bigint;
  readonly currency: string;
  /** What the bank took from the platform, and what it gave back; both zero for an inquiry. */
  readonly withdrawnMinor: bigint;
  readonly returnedMinor: bigint;
  /** The movements are in the currency of the payment, so their amounts can be compared with ours. */
  readonly sameCurrency: boolean;
}

/** The fee inside one movement of the Stripe balance; often zero. */
export interface StripeFeeFact {
  /** txn_... */
  readonly id: string;
  readonly marketTag: string | null;
  readonly feeMinor: bigint;
  readonly currency: string;
}

export interface PaymentRow {
  readonly orderId: string;
  readonly paymentState: string;
  readonly cardMinor: bigint;
  readonly currency: string;
}

export interface RefundRow {
  readonly refundId: string;
  readonly orderId: string;
  readonly cardState: 'pending' | 'succeeded' | 'failed';
  readonly cardMinor: bigint;
  readonly currency: string;
  readonly stripeRefundId: string | null;
}

export interface TransferRow {
  readonly instructionKey: string;
  readonly sellerId: string | null;
  readonly accountRef: string | null;
  readonly amountMinor: bigint | null;
  readonly currency: string | null;
  readonly state: TransferState;
  readonly providerTransferRef: string | null;
  readonly reversedMinor: bigint;
}

export interface DisputeRow {
  readonly id: string;
  readonly orderId: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly fundsWithdrawn: boolean;
  readonly fundsReinstated: boolean;
}

type Subject = Pick<
  MoneyDifference,
  'check' | 'subjectType' | 'subjectRef' | 'providerRef' | 'sellerIds' | 'orderId'
>;

/**
 * A Stripe object nothing of ours matches is another Market's only when its tag names a Market that
 * exists. Without a tag, or with one nobody knows, every Market reports it: twice is better than
 * never.
 */
const isForeign = (tag: string | null, tags: MarketTags): boolean =>
  tag !== null && tag !== tags.own && tags.isConfigured(tag);

const onlyAtStripe = (
  check: MoneyCheckName,
  ref: string,
  stripe: MoneySide,
  sellerIds: readonly string[] = [],
): MoneyDifference => ({
  check,
  kind: 'only-at-stripe',
  subjectType: 'stripe-object',
  subjectRef: ref,
  providerRef: ref,
  sellerIds,
  orderId: null,
  ours: null,
  stripe,
});

/** What a row of ours is called in a difference. */
export type RowSubject = Pick<
  MoneyDifference,
  'subjectType' | 'subjectRef' | 'sellerIds' | 'orderId'
>;

/**
 * What Stripe answered cannot be read: it is told by its id and nothing of it is stored. `row` names
 * the row of ours that carries the id, when that is how it was asked for.
 */
export const unreadable = (
  check: MoneyCheckName,
  ref: string,
  row: RowSubject | null = null,
): MoneyDifference => ({
  check,
  kind: 'unreadable',
  providerRef: ref,
  ...(row ?? { subjectType: 'stripe-object', subjectRef: ref, sellerIds: [], orderId: null }),
  ours: null,
  stripe: null,
});

/** The amount, the currency and the state of two sides that both exist. */
function sidesDiffer(
  subject: Subject,
  ours: MoneySide & { readonly state: string },
  stripe: MoneySide & { readonly state: string },
  tag: string | null,
  tags: MarketTags,
): MoneyDifference[] {
  const found: MoneyDifference[] = [];
  const add = (kind: MoneyDifferenceKind) => found.push({ ...subject, kind, ours, stripe });
  if (ours.currency !== stripe.currency) add('currency');
  else if (ours.amountMinor !== stripe.amountMinor) add('amount');
  if (ours.state !== stripe.state) add('state');
  if (tag !== null && tag !== tags.own) add('market');
  return found;
}

export function judgePayment(
  charge: StripeChargeFact | null,
  row: PaymentRow | null,
  tags: MarketTags,
): Judgement {
  const check = 'buyer-payments';
  if (charge === null) {
    if (row === null || row.paymentState !== 'captured' || row.cardMinor === 0n) return [];
    return [
      {
        check,
        kind: 'only-here',
        subjectType: 'order',
        subjectRef: row.orderId,
        providerRef: null,
        sellerIds: [],
        orderId: row.orderId,
        ours: { amountMinor: row.cardMinor, currency: row.currency, state: 'captured' },
        stripe: null,
      },
    ];
  }
  const stripe = {
    amountMinor: charge.capturedMinor,
    currency: charge.currency,
    state: 'captured',
  };
  if (row === null) {
    return isForeign(charge.marketTag, tags) ? [] : [onlyAtStripe(check, charge.id, stripe)];
  }
  return sidesDiffer(
    {
      check,
      subjectType: 'order',
      subjectRef: row.orderId,
      providerRef: charge.id,
      sellerIds: [],
      orderId: row.orderId,
    },
    { amountMinor: row.cardMinor, currency: row.currency, state: row.paymentState },
    stripe,
    charge.marketTag,
    tags,
  );
}

export function judgeRefund(
  refund: StripeRefundFact | null,
  row: RefundRow | null,
  tags: MarketTags,
): Judgement {
  const check = 'refunds';
  if (refund === null) {
    if (row === null || row.cardState !== 'succeeded' || row.cardMinor === 0n) return [];
    return [
      {
        check,
        kind: 'only-here',
        subjectType: 'refund',
        subjectRef: row.refundId,
        providerRef: null,
        sellerIds: [],
        orderId: row.orderId,
        ours: { amountMinor: row.cardMinor, currency: row.currency, state: row.cardState },
        stripe: null,
      },
    ];
  }
  const stripe = {
    amountMinor: refund.amountMinor,
    currency: refund.currency,
    state: refund.state,
  };
  if (row === null) {
    return isForeign(refund.marketTag, tags) ? [] : [onlyAtStripe(check, refund.id, stripe)];
  }
  const subject: Subject = {
    check,
    subjectType: 'refund',
    subjectRef: row.refundId,
    providerRef: refund.id,
    sellerIds: [],
    orderId: row.orderId,
  };
  const ours = { amountMinor: row.cardMinor, currency: row.currency, state: row.cardState };
  // A second refund at Stripe for the one we made: its own amount and state say nothing about ours.
  if (row.stripeRefundId !== null && row.stripeRefundId !== refund.id) {
    return [{ ...subject, kind: 'reference', ours, stripe }];
  }
  return sidesDiffer(subject, ours, stripe, refund.marketTag, tags);
}

/** `destinationSeller`: whose stored payout account the money went to. */
export function judgeTransfer(
  transfer: StripeTransferFact | null,
  row: TransferRow | null,
  destinationSeller: string | null,
  tags: MarketTags,
): Judgement {
  const check = 'seller-transfers';
  if (transfer === null) {
    if (row === null || row.state !== 'executed') return [];
    return [
      {
        check,
        kind: 'only-here',
        subjectType: 'payout',
        subjectRef: row.instructionKey,
        providerRef: null,
        sellerIds: row.sellerId === null ? [] : [row.sellerId],
        orderId: null,
        ours: { amountMinor: row.amountMinor!, currency: row.currency!, state: row.state },
        stripe: null,
      },
    ];
  }
  const stripe = {
    amountMinor: transfer.amountMinor,
    currency: transfer.currency.toUpperCase(),
    state: 'executed',
  };
  if (row === null) {
    const foreign = isForeign(transfer.marketId, tags);
    if (destinationSeller === null) {
      return foreign ? [] : [onlyAtStripe(check, transfer.id, stripe)];
    }
    // To an account of ours under the tag of another Market of the platform: told, but nobody is
    // held for it, because the same account can be stored in both.
    return [onlyAtStripe(check, transfer.id, stripe, foreign ? [] : [destinationSeller])];
  }
  const subject: Subject = {
    check,
    subjectType: 'payout',
    subjectRef: row.instructionKey,
    providerRef: transfer.id,
    sellerIds: [
      ...new Set([row.sellerId, destinationSeller].filter((id): id is string => id !== null)),
    ],
    orderId: null,
  };
  // A key that was given up before anything was sent has no amount: we say that nothing was sent.
  if (row.amountMinor === null || row.currency === null) {
    const ours = { amountMinor: 0n, currency: stripe.currency, state: row.state };
    return [{ ...subject, kind: 'state', ours, stripe }];
  }
  const ours = { amountMinor: row.amountMinor, currency: row.currency, state: row.state };
  if (row.providerTransferRef !== null && row.providerTransferRef !== transfer.id) {
    return [{ ...subject, kind: 'reference', ours, stripe }];
  }
  const found = sidesDiffer(subject, ours, stripe, transfer.marketId, tags);
  if (transfer.destination !== row.accountRef) {
    found.push({ ...subject, kind: 'account', ours, stripe });
  }
  if (transfer.amountReversedMinor !== row.reversedMinor) {
    found.push({
      ...subject,
      kind: 'reversed',
      ours: { amountMinor: row.reversedMinor, currency: ours.currency, state: null },
      stripe: {
        amountMinor: transfer.amountReversedMinor,
        currency: stripe.currency,
        state: null,
      },
    });
  }
  return found;
}

/** Where the disputed money is: with us still, at the bank, or back with us. */
type DisputeMoney = 'not-taken' | 'taken' | 'part-returned' | 'returned';

/**
 * Compares where the money is, and how much moved. A dispute whose money never moved is not
 * compared: its status is not money. `returned` only when all that was taken came back.
 */
export function judgeDispute(
  dispute: StripeDisputeFact | null,
  row: DisputeRow | null,
  tags: MarketTags,
): Judgement {
  const check = 'disputes';
  const ourState: DisputeMoney =
    row === null || !row.fundsWithdrawn ? 'not-taken' : row.fundsReinstated ? 'returned' : 'taken';
  const ours =
    row === null
      ? null
      : { amountMinor: row.amountMinor, currency: row.currency, state: ourState as string };
  if (dispute === null) {
    if (row === null || ourState === 'not-taken') return [];
    return [
      {
        check,
        kind: 'only-here',
        subjectType: 'dispute',
        subjectRef: row.id,
        providerRef: null,
        sellerIds: [],
        orderId: row.orderId,
        ours,
        stripe: null,
      },
    ];
  }
  const { withdrawnMinor, returnedMinor } = dispute;
  const state: DisputeMoney =
    withdrawnMinor === 0n
      ? 'not-taken'
      : returnedMinor >= withdrawnMinor
        ? 'returned'
        : // Our books know no part of it, so this is always a difference.
          returnedMinor > 0n
          ? 'part-returned'
          : 'taken';
  const moved = state === 'returned' ? returnedMinor : withdrawnMinor;
  const stripe = {
    amountMinor: state === 'not-taken' || !dispute.sameCurrency ? dispute.amountMinor : moved,
    currency: dispute.currency,
    state: state as string,
  };
  if (row === null) {
    return state === 'not-taken' || isForeign(dispute.marketTag, tags)
      ? []
      : [onlyAtStripe(check, dispute.id, stripe)];
  }
  return sidesDiffer(
    {
      check,
      subjectType: 'dispute',
      subjectRef: row.id,
      providerRef: dispute.id,
      sellerIds: [],
      orderId: row.orderId,
    },
    { amountMinor: row.amountMinor, currency: row.currency, state: ourState },
    stripe,
    dispute.marketTag,
    tags,
  );
}

export function judgeFee(
  fee: StripeFeeFact | null,
  row: FeeCharge | null,
  tags: MarketTags,
): Judgement {
  const check = 'stripe-fees';
  const ours =
    row === null ? null : { amountMinor: row.amountMinor, currency: row.currency, state: null };
  const stripe =
    fee === null ? null : { amountMinor: fee.feeMinor, currency: fee.currency, state: null };
  if (row === null) {
    // Most movements carry no fee, and then we store none.
    if (fee === null || fee.feeMinor === 0n || isForeign(fee.marketTag, tags)) return [];
    return [onlyAtStripe(check, fee.id, stripe!)];
  }
  const subject: Subject = {
    check,
    subjectType: 'fee',
    subjectRef: row.id,
    providerRef: fee?.id ?? null,
    sellerIds: [],
    orderId: row.orderId,
  };
  if (stripe === null) return [{ ...subject, kind: 'only-here', ours, stripe }];
  if (ours!.currency !== stripe.currency) return [{ ...subject, kind: 'currency', ours, stripe }];
  if (ours!.amountMinor !== stripe.amountMinor) {
    return [{ ...subject, kind: 'amount', ours, stripe }];
  }
  return [];
}
