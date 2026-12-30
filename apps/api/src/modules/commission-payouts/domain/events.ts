import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition } from '@mondapac/shared-kernel';
import { MARKET_COMMISSION_SETTINGS } from './market-commission-change';
import { SELLER_SETTINGS } from './seller-setting';

/**
 * A seller order is on hold because a payment of its order was disputed (package 8b): written once
 * per (dispute, seller order), when the dispute hold is first placed. Ids only: no reason, amount,
 * buyer or card data reaches the event. The aggregate is the seller order; the version counts the
 * dispute holds the seller order has had, so a second dispute on the same seller order is version 2.
 */
export const SellerOrderDisputed = defineEvent({
  type: 'commission-payouts.seller-order-disputed.v1',
  aggregateType: 'seller-order',
  payload: {
    sellerOrderId: eventField.id(),
    sellerId: eventField.id(),
    orderId: eventField.id(),
    disputeId: eventField.id(),
  },
});

/**
 * An admin reminded a seller to help with a disputed seller order (accounting PR 3.1): the seller gets
 * one more notice in its panel, no mail. Ids only. The aggregate is the reminder (version 1).
 */
export const SellerOrderDisputeReminded = defineEvent({
  type: 'commission-payouts.seller-order-dispute-reminded.v1',
  aggregateType: 'dispute-reminder',
  payload: {
    reminderId: eventField.id(),
    sellerOrderId: eventField.id(),
    sellerId: eventField.id(),
    orderId: eventField.id(),
    disputeId: eventField.id(),
  },
});

/**
 * An admin set or removed a seller's own payout terms (package 6d, carried over from 6b). One event
 * per change; the aggregate is the change itself (a fresh id, version 1), so a seller can have any
 * number of them. Ids only: no schedule, minimum or approval mode reaches the event, and a
 * subscriber reads nothing back (the seller's notice says the terms changed and where to look). Not
 * published any more since the terms have dates (ADR-0077): kept for the events written before.
 */
export const PayoutTermsChanged = defineEvent({
  type: 'commission-payouts.payout-terms-changed.v1',
  aggregateType: 'payout-terms-change',
  payload: {
    changeId: eventField.id(),
    sellerId: eventField.id(),
  },
});

/**
 * A seller whose access was suspended is reinstated (identity), but the `seller-suspended` hold on
 * its payouts stays until an admin releases it (package 6d, carried over from 6b): the admin is
 * told so. Once per access decision (the aggregate is the decision). Ids only.
 */
export const SellerReinstatedHoldRemains = defineEvent({
  type: 'commission-payouts.seller-reinstated-hold-remains.v1',
  aggregateType: 'seller-access-decision',
  payload: {
    decisionId: eventField.id(),
    sellerId: eventField.id(),
  },
});

/**
 * An admin decided who bears a disputed payment on one seller order, or reversed that (net revenue,
 * PR 2.2): the decision can post a ledger row that {@link LedgerRecorded} does not announce. Once
 * per decision, in its unit. Ids only: no bearer, amount or reason; `reporting` reads the rows back
 * through the facade. The aggregate is the decision (version 1).
 */
export const SellerOrderDisputeDecided = defineEvent({
  type: 'commission-payouts.seller-order-dispute-decided.v1',
  aggregateType: 'dispute-decision',
  payload: {
    decisionId: eventField.id(),
    disputeId: eventField.id(),
    orderId: eventField.id(),
    sellerOrderId: eventField.id(),
  },
});

/** What posted rows to a seller order's ledger. */
export const LEDGER_POSTING_CAUSES = ['paid', 'refund', 'cashback', 'cashback-return'] as const;

/**
 * Rows were posted to a seller order's ledger (dashboards upgrade phase 3): the sale, shipping
 * and commission of a paid seller order, the reversal of a refund, a seller-funded cashback or its
 * return. Once per posting that inserted rows, in the unit that inserts them; a replay that writes
 * nothing publishes nothing. The aggregate is the posting (a fresh id, version 1). Ids and the
 * cause only: no amount, rate or line reaches the event; `reporting` reads the posted rows back
 * through the facade. `sourceId` is the refund, the promotions credit or the clawback.
 */
export const LedgerRecorded = defineEvent({
  type: 'commission-payouts.ledger-recorded.v1',
  aggregateType: 'ledger-posting',
  payload: {
    postingId: eventField.id(),
    sellerOrderId: eventField.id(),
    sellerId: eventField.id(),
    orderId: eventField.id(),
    cause: eventField.enumOf(LEDGER_POSTING_CAUSES),
    sourceId: eventField.optional(eventField.id()),
  },
});

/** What happened to a dated version of a Market commission value. */
export const MARKET_COMMISSION_DECISIONS = ['scheduled', 'cancelled', 'started'] as const;

/**
 * A change of the Market's commission was scheduled, cancelled or came into force (ADR-0077): every admin
 * who may change it is told at once. The setting and the step only; no value, name or reason. The
 * aggregate is the version: scheduled is 1, and either cancelled or started is 2.
 */
export const MarketCommissionDecided = defineEvent({
  type: 'commission-payouts.market-commission-decided.v1',
  aggregateType: 'market-commission-version',
  payload: {
    versionId: eventField.id(),
    setting: eventField.enumOf(MARKET_COMMISSION_SETTINGS),
    decision: eventField.enumOf(MARKET_COMMISSION_DECISIONS),
  },
});

/**
 * A change of a category's commission difference was scheduled, cancelled or came into force (ADR-0077):
 * every admin who may change it is told at once. No value, category, name or reason. The aggregate is
 * the version: scheduled is 1, and either cancelled or started is 2.
 */
export const CategoryDifferenceDecided = defineEvent({
  type: 'commission-payouts.category-difference-decided.v1',
  aggregateType: 'category-difference-version',
  payload: {
    versionId: eventField.id(),
    decision: eventField.enumOf(MARKET_COMMISSION_DECISIONS),
  },
});

/**
 * A change of one seller's own payout terms or commission rate was scheduled, cancelled or came into
 * force (ADR-0077): every admin who may change them is told at once. No value, name or reason. The
 * aggregate is the version: scheduled is 1, and either cancelled or started is 2.
 */
export const SellerSettingDecided = defineEvent({
  type: 'commission-payouts.seller-setting-decided.v1',
  aggregateType: 'seller-setting-version',
  payload: {
    versionId: eventField.id(),
    sellerId: eventField.id(),
    setting: eventField.enumOf(SELLER_SETTINGS),
    decision: eventField.enumOf(MARKET_COMMISSION_DECISIONS),
  },
});

/** Every event type commission-payouts publishes, registered with the event catalogue at boot. */
export const COMMISSION_PAYOUTS_EVENTS: readonly EventDefinition[] = [
  SellerOrderDisputed,
  SellerOrderDisputeReminded,
  SellerOrderDisputeDecided,
  PayoutTermsChanged,
  SellerReinstatedHoldRemains,
  LedgerRecorded,
  MarketCommissionDecided,
  CategoryDifferenceDecided,
  SellerSettingDecided,
];
