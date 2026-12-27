import type { Lot } from './lots';

// Settling all the store credit a customer has left (before their account is deleted), with the
// customer's agreement. Promotional credit is given up. Credit from refunds is the customer's own
// money: an admin says whether it was paid back outside the wallet or the customer gave it up.

export const REFUND_OUTCOMES = ['paid-back', 'given-up'] as const;
export type RefundOutcome = (typeof REFUND_OUTCOMES)[number];

/** What is left in a wallet, by where it came from. */
export interface CreditParts {
  readonly promo: bigint;
  readonly refund: bigint;
}

/** What is left in these lots, by source; a lot that expired but was not swept yet counts. */
export const partsOf = (lots: readonly Lot[]): CreditParts =>
  lots.reduce<CreditParts>(
    (sum, lot) => ({ ...sum, [lot.source]: sum[lot.source] + lot.remaining }),
    { promo: 0n, refund: 0n },
  );

/** The support ticket of the agreement: the form of a deletion request's ticket, and no long number. */
const TICKET_REF = /^[A-Za-z0-9][A-Za-z0-9._#/-]{0,63}$/;
const PAYMENT_REF = /^[A-Za-z0-9][A-Za-z0-9._#/-]{2,63}$/;
/** As long as the shortest bank account with its branch, or a card number. */
const ACCOUNT_NUMBER = /([0-9][._#/-]*){12}/;

export const isTicketRef = (value: unknown): value is string =>
  typeof value === 'string' && TICKET_REF.test(value) && !ACCOUNT_NUMBER.test(value);

/** A payment's reference has a letter and no long number: never a card or a bank account. */
export const isPaymentReference = (value: unknown): value is string =>
  typeof value === 'string' &&
  PAYMENT_REF.test(value) &&
  /[A-Za-z]/.test(value) &&
  !ACCOUNT_NUMBER.test(value);

export interface RefundAnswer {
  readonly outcome: RefundOutcome | null;
  readonly paymentReference: string | null;
}

/**
 * What became of the credit from refunds, or the fields that are wrong: an outcome exactly when
 * there is such credit, a payment reference exactly when it was paid back.
 */
export function refundAnswer(
  refund: bigint,
  outcome: unknown,
  paymentReference: unknown,
): RefundAnswer | readonly { path: string; code: string }[] {
  if (refund === 0n) {
    const extra = [
      ...(outcome === undefined ? [] : [{ path: 'refundOutcome', code: 'not-allowed' }]),
      ...(paymentReference === undefined
        ? []
        : [{ path: 'paymentReference', code: 'not-allowed' }]),
    ];
    return extra.length > 0 ? extra : { outcome: null, paymentReference: null };
  }
  if (outcome === 'given-up') {
    return paymentReference === undefined
      ? { outcome, paymentReference: null }
      : [{ path: 'paymentReference', code: 'not-allowed' }];
  }
  if (outcome === 'paid-back') {
    return isPaymentReference(paymentReference)
      ? { outcome, paymentReference }
      : [{ path: 'paymentReference', code: 'format' }];
  }
  return [{ path: 'refundOutcome', code: 'value' }];
}
