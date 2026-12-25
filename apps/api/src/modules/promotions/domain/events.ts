import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition } from '@mondapac/shared-kernel';
import type { CreditKind } from './credit';

// The events promotions publishes (Net revenue PR 1.2, condition R11). The catalogue snapshot
// (`test/contracts/event-catalogue.snapshot.json`) changes with every type here.

/** The credit kinds outside this module: in the event and in the reporting facade. */
export const REPORTED_CREDIT_KINDS = ['cashback', 'referrer-reward', 'referee-reward'] as const;
export type ReportedCreditKind = (typeof REPORTED_CREDIT_KINDS)[number];

const REPORTED_KIND_OF: Readonly<Record<CreditKind, ReportedCreditKind>> = {
  CASHBACK: 'cashback',
  REFERRER_REWARD: 'referrer-reward',
  REFEREE_REWARD: 'referee-reward',
};
export const reportedKindOf = (kind: CreditKind): ReportedCreditKind => REPORTED_KIND_OF[kind];

/**
 * What happened to a credit: `reserved` (the money is committed), `amount-fixed` (the wait for the
 * payout release ended and the amount is final, perhaps lower), `granted` (the wallet holds it),
 * `failed` (it will not be paid), `clawed-back` (a refund took part of it back).
 */
export const CREDIT_CHANGES = [
  'reserved',
  'amount-fixed',
  'granted',
  'failed',
  'clawed-back',
] as const;
export type CreditChange = (typeof CREDIT_CHANGES)[number];

/**
 * A wallet credit a promotion owes changed, in the unit of the change. The aggregate is the change
 * itself (a fresh id, version 1), because a credit has no version column. Ids and codes only: no
 * amount, customer or failure reason; a consumer reads the credit back through
 * `PromotionsReportingFacade`. A test-mode note (RECORDED) moves no money and publishes nothing. A
 * seller-funded cashback publishes too: the read says who pays.
 */
export const CreditChanged = defineEvent({
  type: 'promotions.credit-changed.v1',
  aggregateType: 'promotion-credit-change',
  payload: {
    changeId: eventField.id(),
    creditId: eventField.id(),
    orderId: eventField.optional(eventField.id()),
    kind: eventField.enumOf(REPORTED_CREDIT_KINDS),
    change: eventField.enumOf(CREDIT_CHANGES),
  },
});

/**
 * An admin asked the worker to look at a held referral again, to release it or only to compare it
 * (marketing plan PR 3.3). Promotions handles it itself: the facts of the order and the comparisons
 * are answered to the system only. The aggregate is the request itself (a fresh id, version 1).
 */
export const ReferralCheckRequested = defineEvent({
  type: 'promotions.referral-check-requested.v1',
  aggregateType: 'promotion-referral-check',
  payload: { requestId: eventField.id(), referralId: eventField.id() },
});

/** Every event type promotions publishes, registered with the event catalogue at boot. */
export const PROMOTIONS_EVENTS: readonly EventDefinition[] = [
  CreditChanged,
  ReferralCheckRequested,
];
