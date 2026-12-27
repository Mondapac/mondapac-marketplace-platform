import {
  canonicalQuery,
  closedListPayloadParser,
  SAVED_DATE_PRESETS,
  savedListPayloadParser,
  type ClosedListPayload,
  type ListDefinition,
  type ListQueryField,
} from '../../../lists';
import {
  COMMISSION_PAYOUTS_DISPUTE_VIEW,
  COMMISSION_PAYOUTS_EARNINGS_VIEW,
  COMMISSION_PAYOUTS_MONEY_CHECK_VIEW,
  COMMISSION_PAYOUTS_OWN_SAVED_FILTER_SHARE,
  COMMISSION_PAYOUTS_PAYOUT_VIEW,
  COMMISSION_PAYOUTS_SAVED_FILTER_SHARE,
  COMMISSION_PAYOUTS_SETTLEMENT_VIEW,
} from '../../contracts/permissions';
import { LEDGER_KINDS } from '../../domain/ledger';
import { BLOCKED_REASONS, HELD_SCOPES, HELD_SORT_KEYS, HELD_VIEWS } from '../../domain/held-money';
import { HOLD_REASONS } from '../../domain/payout-hold';
import {
  HOLD_LIST_STATUSES,
  HOLD_SORT_KEYS,
  LEDGER_SORT_KEYS,
} from '../../domain/seller-page-lists';
import {
  DISPUTE_LIST_VIEWS,
  DISPUTE_MONEY_STATES,
  DISPUTE_OWNER_FILTERS,
  DISPUTE_SORT_KEYS,
} from '../../domain/admin-dispute-list';
import {
  PAYOUT_LIST_VIEWS,
  PAYOUT_SORT_KEYS,
  PAYOUT_VIEW_STATES,
} from '../../domain/admin-payout-list';
import {
  MONEY_DIFFERENCE_SORT_KEYS,
  MONEY_DIFFERENCE_VIEWS,
} from '../../domain/admin-money-check-list';
import { MONEY_CHECKS } from '../../domain/money-check';
import { DISPUTE_STATUSES } from '../../domain/dispute';
import { PAYOUT_STATES } from '../../domain/payout';
import { APPROVAL_MODES } from '../../domain/payout-terms';
import { OWN_PAYOUT_SORT_KEYS } from '../../domain/own-payout-list';
import { PAYOUT_ORDER_SORT_KEYS, PAYOUT_ORDER_VIEWS } from '../../domain/payout-breakdown';
import { parseOwnPayoutSelector } from '../own-payout-list-flow';

// The lists commission-payouts registers with `lists` (super list phase 4, PR10) so they have
// saved filters through the generic routes: the admin Payouts list (21), the admin Disputes
// list (23) and the differences of the admin page Money checks; and, on the seller routes, the seller Earnings › Payouts list (33). The keys are the
// ones that guard each list. The admin lists save the words of their filter panel: a date is a
// relative preset and an amount a whole-unit step, so a shared "last 7 days" stays the last 7 days.
// Search text and the seller of a link are never saved. The seller list still goes through its own
// query reading.

/** A lowest amount above the highest one: the list would refuse it. */
const amountRange = (
  filters: ClosedListPayload['filters'],
): readonly { readonly path: string; readonly code: string }[] => {
  const min = filters?.['minAmount'];
  const max = filters?.['maxAmount'];
  return typeof min === 'string' && typeof max === 'string' && Number(min) > Number(max)
    ? [{ path: 'payload.filters.maxAmount', code: 'range' }]
    : [];
};

/** The amounts the Payouts filter panel offers, in whole units of the Market currency. */
const PAYOUT_AMOUNT_STEPS = ['10', '50', '100', '500', '1000', '5000'] as const;

const PAYOUTS: ListDefinition = {
  listKey: 'admin.commission-payouts.payouts',
  population: 'admin',
  viewKey: COMMISSION_PAYOUTS_PAYOUT_VIEW.key,
  shareKey: COMMISSION_PAYOUTS_SAVED_FILTER_SHARE.key,
  parsePayload: closedListPayloadParser({
    views: PAYOUT_LIST_VIEWS,
    defaultView: 'all',
    filters: [
      ['status', { kind: 'word', values: PAYOUT_STATES }],
      ['approvalMode', { kind: 'word', values: APPROVAL_MODES }],
      ['created', { kind: 'word', values: SAVED_DATE_PRESETS }],
      ['minAmount', { kind: 'word', values: PAYOUT_AMOUNT_STEPS }],
      ['maxAmount', { kind: 'word', values: PAYOUT_AMOUNT_STEPS }],
    ],
    sorts: PAYOUT_SORT_KEYS,
    check: ({ view, filters }) => {
      const states: readonly string[] =
        PAYOUT_VIEW_STATES[view as keyof typeof PAYOUT_VIEW_STATES] ?? PAYOUT_STATES;
      const status = filters?.['status'];
      return [
        // A status the view does not show would only open an empty list.
        ...(typeof status === 'string' && !states.includes(status)
          ? [{ path: 'payload.filters.status', code: 'outside-view' }]
          : []),
        ...amountRange(filters),
      ];
    },
  }),
};

/** When the evidence is due, counted from the moment the filter is opened. */
const EVIDENCE_DUE_PRESETS = ['overdue', 'next-24-hours', 'next-3-days', 'next-7-days'] as const;

const DISPUTES: ListDefinition = {
  listKey: 'admin.commission-payouts.disputes',
  population: 'admin',
  viewKey: COMMISSION_PAYOUTS_DISPUTE_VIEW.key,
  shareKey: COMMISSION_PAYOUTS_SAVED_FILTER_SHARE.key,
  parsePayload: closedListPayloadParser({
    views: DISPUTE_LIST_VIEWS,
    defaultView: 'all',
    filters: [
      ['status', { kind: 'word', values: DISPUTE_STATUSES }],
      ['money', { kind: 'word', values: DISPUTE_MONEY_STATES }],
      ['owner', { kind: 'word', values: DISPUTE_OWNER_FILTERS }],
      ['evidenceDue', { kind: 'word', values: EVIDENCE_DUE_PRESETS }],
      ['opened', { kind: 'word', values: SAVED_DATE_PRESETS }],
    ],
    sorts: DISPUTE_SORT_KEYS,
  }),
};

const MONEY_DIFFERENCES: ListDefinition = {
  listKey: 'admin.commission-payouts.money-differences',
  population: 'admin',
  viewKey: COMMISSION_PAYOUTS_MONEY_CHECK_VIEW.key,
  shareKey: COMMISSION_PAYOUTS_SAVED_FILTER_SHARE.key,
  parsePayload: closedListPayloadParser({
    views: MONEY_DIFFERENCE_VIEWS,
    defaultView: 'open',
    filters: [
      ['check', { kind: 'word', values: MONEY_CHECKS }],
      ['found', { kind: 'word', values: SAVED_DATE_PRESETS }],
    ],
    sorts: MONEY_DIFFERENCE_SORT_KEYS,
  }),
};

const OWN_PAYOUTS: ListDefinition = {
  // One set of filters per store; a member may share one with the store. The list itself is
  // own-resources; its saved filters need the earnings key, like its export and the ledger.
  listKey: 'seller.commission-payouts.payouts',
  population: 'seller',
  scope: 'store',
  viewKey: COMMISSION_PAYOUTS_EARNINGS_VIEW.key,
  shareKey: COMMISSION_PAYOUTS_OWN_SAVED_FILTER_SHARE.key,
  parsePayload: savedListPayloadParser({
    // The status tabs are a filter of the query, not views.
    views: null,
    filterKeys: ['status', 'from', 'to', 'minAmount', 'maxAmount'],
    sorts: OWN_PAYOUT_SORT_KEYS,
    read(query) {
      const fields: ListQueryField[] = [];
      const selector = parseOwnPayoutSelector(query, fields);
      return {
        fields,
        canonical: canonicalQuery({
          q: selector.payoutId,
          status: selector.status,
          from: selector.from,
          to: selector.to,
          minAmount: selector.minAmount,
          maxAmount: selector.maxAmount,
        }),
      };
    },
  }),
};

// The two lists of the admin seller page (seller page v2, phase 6, lists 27 and 28). One seller's
// rows: the seller comes from the page, never from the saved document. The vocabulary mirrors the
// filters of their list routes, so a saved filter always opens. Search text is never saved. Both
// are guarded by the settlement key their list routes check.

/** The amounts the filter panel offers, in whole units of the Market currency. */
const AMOUNT_STEPS = ['10', '50', '100', '500', '1000'] as const;

const ledgerList = (listKey: string): ListDefinition => ({
  listKey,
  population: 'admin',
  viewKey: COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
  shareKey: COMMISSION_PAYOUTS_SAVED_FILTER_SHARE.key,
  parsePayload: closedListPayloadParser({
    views: ['all'],
    defaultView: 'all',
    filters: [
      ['kind', { kind: 'word', values: LEDGER_KINDS }],
      ['side', { kind: 'word', values: ['credit', 'debit'] }],
      ['recorded', { kind: 'word', values: SAVED_DATE_PRESETS }],
      ['minAmount', { kind: 'word', values: AMOUNT_STEPS }],
      ['maxAmount', { kind: 'word', values: AMOUNT_STEPS }],
    ],
    sorts: LEDGER_SORT_KEYS,
    check: ({ filters }) => amountRange(filters),
  }),
});

const SELLER_LEDGER = ledgerList('admin.commission-payouts.seller-ledger');

/** The Market-wide Ledger page (accounting plan 2.3): the same words, for every seller's rows. */
const MARKET_LEDGER = ledgerList('admin.commission-payouts.ledger');

const SELLER_HOLDS: ListDefinition = {
  listKey: 'admin.commission-payouts.seller-holds',
  population: 'admin',
  viewKey: COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
  shareKey: COMMISSION_PAYOUTS_SAVED_FILTER_SHARE.key,
  parsePayload: closedListPayloadParser({
    views: ['all'],
    defaultView: 'all',
    filters: [
      ['status', { kind: 'word', values: HOLD_LIST_STATUSES }],
      ['reason', { kind: 'word', values: HOLD_REASONS }],
      ['origin', { kind: 'word', values: ['admin', 'system'] }],
      ['scope', { kind: 'word', values: ['seller', 'order'] }],
      ['placed', { kind: 'word', values: SAVED_DATE_PRESETS }],
    ],
    sorts: HOLD_SORT_KEYS,
  }),
};

// The orders of one payout (accounting PR 2.4), for an admin and for the seller. The payout comes
// from the page, never from the saved document, so a filter fits every payout. The amounts are the
// minor units the list's own query takes.
const MINOR_AMOUNT = /^[0-9]{1,15}$/;
const payoutOrdersPayload = closedListPayloadParser({
  views: PAYOUT_ORDER_VIEWS,
  defaultView: 'all',
  filters: [
    ['paid', { kind: 'word', values: SAVED_DATE_PRESETS }],
    ['minAmount', { kind: 'text', pattern: MINOR_AMOUNT }],
    ['maxAmount', { kind: 'text', pattern: MINOR_AMOUNT }],
  ],
  sorts: PAYOUT_ORDER_SORT_KEYS,
  check: ({ filters }) => amountRange(filters),
});

const PAYOUT_ORDERS: ListDefinition = {
  listKey: 'admin.commission-payouts.payout-orders',
  population: 'admin',
  viewKey: COMMISSION_PAYOUTS_PAYOUT_VIEW.key,
  shareKey: COMMISSION_PAYOUTS_SAVED_FILTER_SHARE.key,
  parsePayload: payoutOrdersPayload,
};

const OWN_PAYOUT_ORDERS: ListDefinition = {
  listKey: 'seller.commission-payouts.payout-orders',
  population: 'seller',
  scope: 'store',
  viewKey: COMMISSION_PAYOUTS_EARNINGS_VIEW.key,
  shareKey: COMMISSION_PAYOUTS_OWN_SAVED_FILTER_SHARE.key,
  parsePayload: payoutOrdersPayload,
};

const HELD_MONEY: ListDefinition = {
  listKey: 'admin.commission-payouts.held-money',
  population: 'admin',
  viewKey: COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
  shareKey: COMMISSION_PAYOUTS_SAVED_FILTER_SHARE.key,
  parsePayload: closedListPayloadParser({
    views: HELD_VIEWS,
    defaultView: 'all',
    filters: [
      ['reason', { kind: 'word', values: [...HOLD_REASONS, ...BLOCKED_REASONS] }],
      ['scope', { kind: 'word', values: HELD_SCOPES }],
      ['since', { kind: 'word', values: SAVED_DATE_PRESETS }],
      ['minAmount', { kind: 'word', values: PAYOUT_AMOUNT_STEPS }],
      ['maxAmount', { kind: 'word', values: PAYOUT_AMOUNT_STEPS }],
    ],
    sorts: HELD_SORT_KEYS,
    check: ({ filters }) => amountRange(filters),
  }),
};

export const COMMISSION_PAYOUTS_LISTS: readonly ListDefinition[] = [
  PAYOUTS,
  DISPUTES,
  MONEY_DIFFERENCES,
  OWN_PAYOUTS,
  SELLER_LEDGER,
  MARKET_LEDGER,
  SELLER_HOLDS,
  PAYOUT_ORDERS,
  OWN_PAYOUT_ORDERS,
  HELD_MONEY,
];
