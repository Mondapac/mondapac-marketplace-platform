import {
  canonicalQuery,
  closedListPayloadParser,
  SAVED_DATE_PRESETS,
  savedListPayloadParser,
  type ListDefinition,
  type ListQueryField,
} from '../../../lists';
import {
  COMMISSION_PAYOUTS_DISPUTE_VIEW,
  COMMISSION_PAYOUTS_EARNINGS_VIEW,
  COMMISSION_PAYOUTS_OWN_SAVED_FILTER_SHARE,
  COMMISSION_PAYOUTS_PAYOUT_VIEW,
  COMMISSION_PAYOUTS_SAVED_FILTER_SHARE,
  COMMISSION_PAYOUTS_SETTLEMENT_VIEW,
} from '../../contracts/permissions';
import { LEDGER_KINDS } from '../../domain/ledger';
import { HOLD_REASONS } from '../../domain/payout-hold';
import {
  HOLD_LIST_STATUSES,
  HOLD_SORT_KEYS,
  LEDGER_SORT_KEYS,
} from '../../domain/seller-page-lists';
import { DISPUTE_LIST_VIEWS, DISPUTE_SORT_KEYS } from '../../domain/admin-dispute-list';
import { PAYOUT_LIST_VIEWS, PAYOUT_SORT_KEYS } from '../../domain/admin-payout-list';
import { OWN_PAYOUT_SORT_KEYS } from '../../domain/own-payout-list';
import { parseDisputeSelector } from '../admin-dispute-list-flow';
import { parsePayoutSelector } from '../admin-payout-list-flow';
import { parseOwnPayoutSelector } from '../own-payout-list-flow';

// The lists commission-payouts registers with `lists` (super list phase 4, PR10) so they have
// saved filters through the generic routes: the admin Payouts list (21) and the admin Disputes
// list (23); and, on the seller routes, the seller Earnings › Payouts list (33). The selector
// keys of a saved filter go through the list's own reading, so a saved value is exactly one the
// list accepts; the keys are the ones that guard each list.

const PAYOUTS: ListDefinition = {
  listKey: 'admin.commission-payouts.payouts',
  population: 'admin',
  viewKey: COMMISSION_PAYOUTS_PAYOUT_VIEW.key,
  shareKey: COMMISSION_PAYOUTS_SAVED_FILTER_SHARE.key,
  parsePayload: savedListPayloadParser({
    views: PAYOUT_LIST_VIEWS,
    filterKeys: [
      'status',
      'search',
      'sellerId',
      'approvalMode',
      'from',
      'to',
      'minAmount',
      'maxAmount',
    ],
    sorts: PAYOUT_SORT_KEYS,
    read(query) {
      const fields: ListQueryField[] = [];
      const { filter, search } = parsePayoutSelector(query, fields);
      return {
        fields,
        canonical: canonicalQuery({
          q: filter.payoutId,
          status: filter.state,
          search,
          sellerId: filter.sellerId,
          approvalMode: filter.approvalMode,
          from: filter.from,
          to: filter.to,
          minAmount: filter.minAmount,
          maxAmount: filter.maxAmount,
        }),
      };
    },
  }),
};

const DISPUTES: ListDefinition = {
  listKey: 'admin.commission-payouts.disputes',
  population: 'admin',
  viewKey: COMMISSION_PAYOUTS_DISPUTE_VIEW.key,
  shareKey: COMMISSION_PAYOUTS_SAVED_FILTER_SHARE.key,
  parsePayload: savedListPayloadParser({
    views: DISPUTE_LIST_VIEWS,
    filterKeys: [
      'status',
      'money',
      'search',
      'sellerId',
      'from',
      'to',
      'dueBefore',
      'minAmount',
      'maxAmount',
    ],
    sorts: DISPUTE_SORT_KEYS,
    read(query) {
      const fields: ListQueryField[] = [];
      const { filter, orderReference, sellerId, search } = parseDisputeSelector(query, fields);
      return {
        fields,
        canonical: canonicalQuery({
          q: filter.caseOrOrderId ?? orderReference,
          status: filter.status,
          money: filter.moneyState,
          search,
          sellerId,
          from: filter.from,
          to: filter.to,
          dueBefore: filter.dueBefore,
          minAmount: filter.minAmount,
          maxAmount: filter.maxAmount,
        }),
      };
    },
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

const SELLER_LEDGER: ListDefinition = {
  listKey: 'admin.commission-payouts.seller-ledger',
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
    check: ({ filters }) => {
      const min = filters?.['minAmount'];
      const max = filters?.['maxAmount'];
      return typeof min === 'string' && typeof max === 'string' && Number(min) > Number(max)
        ? [{ path: 'payload.filters.maxAmount', code: 'range' }]
        : [];
    },
  }),
};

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

export const COMMISSION_PAYOUTS_LISTS: readonly ListDefinition[] = [
  PAYOUTS,
  DISPUTES,
  OWN_PAYOUTS,
  SELLER_LEDGER,
  SELLER_HOLDS,
];
