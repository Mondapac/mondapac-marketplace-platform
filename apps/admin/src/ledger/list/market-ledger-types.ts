// The Ledger page (accounting plan 2.3): the answer of GET commission-payouts/admin/ledger
// (apps/api commission-payouts.controller) and the list's own state. The kinds, filters, sorts,
// optional columns and saved document are those of the seller page's ledger; here the seller is a
// filter and the list opens on the last 30 days.

import {
  DEFAULT_QUERY as SELLER_DEFAULT_QUERY,
  type Filters,
  type Query,
} from '../../commission/ledger/ledger-list-types.ts';
import type { LedgerEntry } from '../../commission/types.ts';

export const VIEW_PERMISSION = 'commission-payouts.settlement.view';
/** The list key of the saved filters (generic routes of the lists module). */
export const LIST_KEY = 'admin.commission-payouts.ledger';

/** The columns always shown, in their order (the kind is the card's title on a phone). */
export const FIXED_COLUMNS = ['kind', 'amount', 'seller', 'order', 'recorded'] as const;

export interface MarketLedgerRow extends Omit<LedgerEntry, 'kind' | 'direction' | 'actions'> {
  readonly sellerId: string;
  readonly storeName: string | null;
  /** `MP-7K3D-9QXA`; null without the key to see orders, or when it cannot be read. */
  readonly orderReference: string | null;
  readonly sellerOrderReference: string | null;
  /** A kind of `LEDGER_KINDS`, or one a newer version wrote. */
  readonly kind: string;
  /** Null for a kind the API does not know. */
  readonly direction: 'credit' | 'debit' | null;
  readonly currency: string;
}

export interface MarketLedgerPage {
  readonly entries: readonly MarketLedgerRow[];
  readonly nextCursor: string | null;
  /** Page numbers only; null with Previous and next. */
  readonly total: number | null;
  readonly page: number | null;
  readonly pageSize: number;
}

export interface MarketLedgerQuery extends Query {
  /** One seller's rows, or null for every seller. */
  readonly sellerId: string | null;
}

export const DEFAULT_FILTERS: Filters = { recorded: 'last-30-days' };

export const DEFAULT_QUERY: MarketLedgerQuery = {
  ...SELLER_DEFAULT_QUERY,
  filters: DEFAULT_FILTERS,
  sellerId: null,
};

/** The filters are the ones the list opens with: there is nothing to save. */
export const isDefaultFilters = (filters: Filters): boolean =>
  Object.keys(filters).length === 1 && filters.recorded === DEFAULT_FILTERS.recorded;
