import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { SORT_IDS, type SavedFilterListKey } from '../../domain/saved-view';

// The order lists that have saved filters: for each, its key, who uses it and the vocabulary of a
// saved filter's document (the Orders lists, and the admin Sales lists Shipments, Refunds and
// Invoices, whose panels use the generic lists routes). A new list is a
// new entry here (the table keeps any dotted key). The vocabulary mirrors what the panels ask the
// list routes for (`GET ordering/admin/orders`, `GET ordering/seller/orders`).

export type ValidationFailure = {
  readonly code: 'validation.failed';
  readonly fields: readonly { readonly path: string; readonly code: string }[];
};

export const invalid = (path: string, code: string): { ok: false; error: ValidationFailure } =>
  err({ code: 'validation.failed', fields: [{ path, code }] }) as {
    ok: false;
    error: ValidationFailure;
  };

// The status tabs of before the stage chips stay valid (saved filters keep opening), then the chips
// of the Orders list's groups (design "Shipments and Orders", section 3).
const ADMIN_TABS = [
  'all',
  'pending-payment',
  'confirmed',
  'cancelled',
  'awaiting-acceptance',
  'pickup-waiting',
  'courier-problems',
  'cost-over-cap',
  'awaiting-payment',
  'to-prepare',
  'ready',
  'shipped',
  'delivered',
  'refunded',
] as const;
const DELIVERY_METHOD_FILTERS = ['pickup', 'instant', 'same_day', 'scheduled'] as const;
const ATTENTION_FILTERS = [
  'no-carrier',
  'carrier-unknown',
  'cancel-unknown',
  'carrier-exception',
  'carrier-cancelled',
] as const;
const CANCEL_KIND_FILTERS = [
  'admin',
  'seller-rejected',
  'customer',
  'expired',
  'not-ready',
  'uncollected',
] as const;
const PRESET_FILTERS = [
  'today',
  'yesterday',
  'last-7-days',
  'last-30-days',
  'this-month',
  'last-month',
] as const;
/** The part filters the Orders list took from Shipments, each one word of its own vocabulary. */
const VOCABULARY_FILTERS: Readonly<Record<string, readonly string[]>> = {
  deliveryMethod: DELIVERY_METHOD_FILTERS,
  attention: ATTENTION_FILTERS,
  cancelKind: CANCEL_KIND_FILTERS,
  placed: PRESET_FILTERS,
  paid: PRESET_FILTERS,
  shipped: PRESET_FILTERS,
};
// to-ship stays valid for filters saved before the accept-flow tabs (its own tab is gone).
const SELLER_TABS = [
  'all',
  'awaiting-acceptance',
  'preparing',
  'ready',
  'closed',
  'to-ship',
  'shipped',
  'delivered',
] as const;
const PAYMENT_STATES = ['none', 'authorised', 'captured', 'voided'] as const;
const FULFILMENTS = ['to-ship', 'shipped', 'delivered'] as const;

/** The closed document of a saved filter, in its canonical form (an empty part is left out). */
export interface OrderFilterPayload {
  readonly v: 1;
  readonly tab: string;
  readonly filters?: {
    readonly paymentState?: string;
    readonly fulfilment?: string;
    readonly from?: string;
    readonly to?: string;
    readonly deliveryMethod?: string;
    readonly attention?: string;
    readonly cancelKind?: string;
    readonly placed?: string;
    readonly paid?: string;
    readonly shipped?: string;
  };
  readonly sort?: string;
}

/**
 * The closed document of a saved filter of an admin Sales list (Shipments, Refunds, Invoices), in
 * its canonical form: `v` and `tab` always; `filters` only when one is set, in the list's order;
 * `sort` and `direction` only when given. Every value is a word of the list's vocabulary: a date
 * filter is a relative preset the panel resolves in the list's time zone when the filter is
 * opened, never a stored date. Search text is never part of it.
 */
export interface SalesListFilterPayload {
  readonly v: 1;
  readonly tab: string;
  readonly filters?: Readonly<Record<string, string>>;
  readonly sort?: string;
  readonly direction?: 'asc' | 'desc';
}

/** The canonical document of any order list's saved filter. */
export type SavedFilterPayload = OrderFilterPayload | SalesListFilterPayload;

export interface SavedFilterListDefinition {
  readonly key: SavedFilterListKey;
  readonly population: 'admin' | 'seller';
  /** Whether a filter of this list can be shared with everyone. */
  readonly shareable: boolean;
  readonly parsePayload: (value: unknown) => Result<SavedFilterPayload, ValidationFailure>;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (value: unknown): value is string =>
  typeof value === 'string' && DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  path: string,
): Result<T, ValidationFailure> {
  if (typeof value !== 'string') return invalid(path, 'type');
  const found = allowed.find((candidate) => candidate === value);
  return found === undefined ? invalid(path, 'value') : ok(found);
}

function payloadParser(options: {
  readonly tabs: readonly string[];
  readonly filterKeys: readonly (
    | 'paymentState'
    | 'fulfilment'
    | 'from'
    | 'to'
    | 'deliveryMethod'
    | 'attention'
    | 'cancelKind'
    | 'placed'
    | 'paid'
    | 'shipped'
  )[];
  /** Sort ids the list takes besides the shared ones. */
  readonly extraSorts?: readonly string[];
}): (value: unknown) => Result<OrderFilterPayload, ValidationFailure> {
  return (value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return invalid('payload', 'type');
    }
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!['v', 'tab', 'filters', 'sort'].includes(key)) {
        return invalid(`payload.${key}`, 'unknown');
      }
    }
    if (record['v'] !== 1) return invalid('payload.v', 'value');
    const tab = oneOf(record['tab'] ?? 'all', options.tabs, 'payload.tab');
    if (!tab.ok) return tab;

    const filters: { -readonly [K in keyof NonNullable<OrderFilterPayload['filters']>]: string } =
      {};
    const rawFilters = record['filters'];
    if (rawFilters !== undefined && rawFilters !== null) {
      if (typeof rawFilters !== 'object' || Array.isArray(rawFilters)) {
        return invalid('payload.filters', 'type');
      }
      const given = rawFilters as Record<string, unknown>;
      for (const key of Object.keys(given)) {
        if (!(options.filterKeys as readonly string[]).includes(key)) {
          return invalid(`payload.filters.${key}`, 'unknown');
        }
      }
      for (const key of options.filterKeys) {
        const entry = given[key];
        if (entry === undefined || entry === null || entry === '') continue;
        const path = `payload.filters.${key}`;
        if (key === 'paymentState') {
          const found = oneOf(entry, PAYMENT_STATES, path);
          if (!found.ok) return found;
          filters.paymentState = found.value;
        } else if (key === 'fulfilment') {
          const found = oneOf(entry, FULFILMENTS, path);
          if (!found.ok) return found;
          filters.fulfilment = found.value;
        } else if (key in VOCABULARY_FILTERS) {
          const found = oneOf(entry, VOCABULARY_FILTERS[key] ?? [], path);
          if (!found.ok) return found;
          filters[key] = found.value;
        } else {
          if (!isDay(entry)) return invalid(path, 'format');
          filters[key] = entry;
        }
      }
      if (filters.from !== undefined && filters.to !== undefined && filters.to < filters.from) {
        return invalid('payload.filters.to', 'range');
      }
    }

    let sort: string | undefined;
    if (record['sort'] !== undefined && record['sort'] !== null) {
      const found = oneOf(
        record['sort'],
        [...SORT_IDS, ...(options.extraSorts ?? [])],
        'payload.sort',
      );
      if (!found.ok) return found;
      if (found.value !== 'newest') sort = found.value;
    }

    return ok({
      v: 1,
      tab: tab.value,
      ...(Object.keys(filters).length > 0 ? { filters } : {}),
      ...(sort !== undefined ? { sort } : {}),
    });
  };
}

/** The relative date presets of a Sales list's date filter (resolved by the panel, never stored as dates). */
const DATE_PRESETS = [
  'today',
  'yesterday',
  'last-7-days',
  'last-30-days',
  'this-month',
  'last-month',
] as const;
const DIRECTIONS = ['asc', 'desc'] as const;
/** The couriers of the platform, as the panel offers them. */
const COURIERS = [
  'mondapac_drive',
  'uber_direct',
  'zoom2u',
  'doordash_drive',
  'auspost',
  'fake_test',
] as const;

/** A code whose list belongs to the Market (a region): its form only. */
function codeOf(value: unknown, form: RegExp, path: string): Result<string, ValidationFailure> {
  return typeof value === 'string' && form.test(value) ? ok(value) : invalid(path, 'value');
}

/**
 * The parser of a Sales list's document. Each filter is one word of its own vocabulary; an empty
 * entry (absent, null or '') is dropped. Refusals use the same paths and codes as the order list.
 */
function salesListParser(options: {
  readonly tabs: readonly string[];
  readonly defaultTab: string;
  /** The filters in their canonical order, each with its vocabulary, or the form of its codes. */
  readonly filters: readonly (readonly [string, readonly string[] | RegExp])[];
  readonly sorts: readonly string[];
}): (value: unknown) => Result<SalesListFilterPayload, ValidationFailure> {
  const filterKeys = options.filters.map(([key]) => key);
  return (value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return invalid('payload', 'type');
    }
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!['v', 'tab', 'filters', 'sort', 'direction'].includes(key)) {
        return invalid(`payload.${key}`, 'unknown');
      }
    }
    if (record['v'] !== 1) return invalid('payload.v', 'value');
    const tab = oneOf(record['tab'] ?? options.defaultTab, options.tabs, 'payload.tab');
    if (!tab.ok) return tab;

    const filters: Record<string, string> = {};
    const rawFilters = record['filters'];
    if (rawFilters !== undefined && rawFilters !== null) {
      if (typeof rawFilters !== 'object' || Array.isArray(rawFilters)) {
        return invalid('payload.filters', 'type');
      }
      const given = rawFilters as Record<string, unknown>;
      for (const key of Object.keys(given)) {
        if (!filterKeys.includes(key)) return invalid(`payload.filters.${key}`, 'unknown');
      }
      for (const [key, allowed] of options.filters) {
        const entry = given[key];
        if (entry === undefined || entry === null || entry === '') continue;
        const path = `payload.filters.${key}`;
        const found =
          allowed instanceof RegExp ? codeOf(entry, allowed, path) : oneOf(entry, allowed, path);
        if (!found.ok) return found;
        filters[key] = found.value;
      }
    }

    let sort: string | undefined;
    if (record['sort'] !== undefined && record['sort'] !== null) {
      const found = oneOf(record['sort'], options.sorts, 'payload.sort');
      if (!found.ok) return found;
      sort = found.value;
    }
    let direction: 'asc' | 'desc' | undefined;
    if (record['direction'] !== undefined && record['direction'] !== null) {
      const found = oneOf(record['direction'], DIRECTIONS, 'payload.direction');
      if (!found.ok) return found;
      direction = found.value;
    }

    return ok({
      v: 1,
      tab: tab.value,
      ...(Object.keys(filters).length > 0 ? { filters } : {}),
      ...(sort !== undefined ? { sort } : {}),
      ...(direction !== undefined ? { direction } : {}),
    });
  };
}

const LISTS: readonly SavedFilterListDefinition[] = [
  {
    key: 'admin.ordering.orders',
    population: 'admin',
    shareable: true,
    parsePayload: payloadParser({
      tabs: ADMIN_TABS,
      filterKeys: [
        'paymentState',
        'fulfilment',
        'from',
        'to',
        'deliveryMethod',
        'attention',
        'cancelKind',
        'placed',
        'paid',
        'shipped',
      ],
      extraSorts: ['accept-by', 'ready'],
    }),
  },
  {
    key: 'seller.ordering.orders',
    population: 'seller',
    shareable: false,
    parsePayload: payloadParser({
      tabs: SELLER_TABS,
      filterKeys: ['from', 'to'],
    }),
  },
  {
    key: 'admin.ordering.shipments',
    population: 'admin',
    shareable: true,
    parsePayload: salesListParser({
      // The courier tabs (Fulfilment phase 5), then the stage tabs of before, which stay valid so
      // that saved filters keep opening (the panel sends them to the Orders list's chips).
      tabs: [
        'all',
        'courier-waiting',
        'courier-problems',
        'courier-booked',
        'courier-on-the-way',
        'courier-delivered',
        'attention',
        'cost-over-cap',
        'awaiting-acceptance',
        'to-prepare',
        'ready',
        'pickup-waiting',
        'shipped',
        'delivered',
        'cancelled',
        'refunded',
      ],
      defaultTab: 'all',
      filters: [
        ['deliveryMethod', ['pickup', 'instant', 'same_day', 'scheduled']],
        [
          'attention',
          [
            'any',
            'no-carrier',
            'carrier-unknown',
            'cancel-unknown',
            'carrier-exception',
            'carrier-cancelled',
          ],
        ],
        [
          'cancelKind',
          ['admin', 'seller-rejected', 'customer', 'expired', 'not-ready', 'uncollected'],
        ],
        ['paid', DATE_PRESETS],
        ['shipped', DATE_PRESETS],
      ],
      sorts: ['paid', 'accept-by', 'ready', 'shipped', 'delivered', 'total'],
    }),
  },
  {
    key: 'admin.ordering.pickups',
    population: 'admin',
    shareable: true,
    // The Pickups list (Fulfilment phase 5): the pickup parts by where the handover stands.
    parsePayload: salesListParser({
      tabs: ['pickup-all', 'pickup-waiting', 'pickup-collected', 'pickup-uncollected'],
      defaultTab: 'pickup-all',
      filters: [
        [
          'cancelKind',
          ['admin', 'seller-rejected', 'customer', 'expired', 'not-ready', 'uncollected'],
        ],
        ['paid', DATE_PRESETS],
      ],
      sorts: ['paid', 'ready', 'delivered', 'total'],
    }),
  },
  {
    key: 'admin.ordering.delivery-costs',
    population: 'admin',
    shareable: true,
    // The Deliveries list (reporting, delivery cost report PR 2.3). A custom paid range is not kept:
    // a saved date filter is a preset, so that it still means something next month.
    parsePayload: salesListParser({
      tabs: ['all', 'loss', 'cost-over-cap', 'in-progress', 'delivered', 'cancelled'],
      defaultTab: 'all',
      filters: [
        ['deliveryMethod', ['instant', 'same_day', 'scheduled']],
        ['fleet', COURIERS],
        ['courier', [...COURIERS, 'not-recorded']],
        ['state', /^(?:[A-Z0-9]{1,3}|not-recorded)$/],
        ['freeDelivery', ['threshold', 'offer', 'both', 'not-recorded']],
        [
          'costStatus',
          ['known', 'confirmed', 'estimate', 'unknown', 'waiting', 'not-counted', 'not-recorded'],
        ],
        ['paid', DATE_PRESETS],
      ],
      sorts: ['paid', 'result', 'courier-cost', 'buyer-paid', 'fleet-price', 'margin'],
    }),
  },
  {
    key: 'admin.ordering.refunds',
    population: 'admin',
    shareable: true,
    parsePayload: salesListParser({
      tabs: ['all', 'pending', 'succeeded', 'failed'],
      defaultTab: 'all',
      filters: [
        [
          'reason',
          [
            'not-received',
            'damaged',
            'wrong-item',
            'not-as-described',
            'seller-cancelled',
            'item-unavailable',
            'seller-rejected',
            'customer-cancelled',
            'acceptance-expired',
            'not-ready-in-time',
            'not-collected',
            'other',
          ],
        ],
        ['actor', ['admin', 'seller', 'customer', 'system']],
        ['lossBearer', ['seller', 'platform']],
        ['ledger', ['waiting', 'recorded']],
        ['requested', DATE_PRESETS],
      ],
      sorts: ['requested', 'settled', 'amount'],
    }),
  },
  {
    // The Invoices page: order confirmations and credit notes.
    key: 'admin.ordering.documents',
    population: 'admin',
    shareable: true,
    parsePayload: salesListParser({
      tabs: ['order-confirmation', 'credit-note'],
      defaultTab: 'order-confirmation',
      filters: [['issued', DATE_PRESETS]],
      sorts: ['issued', 'amount'],
    }),
  },
];

/** The list a request names, or null for a key no list has. */
export function savedFilterListOf(key: unknown): SavedFilterListDefinition | null {
  return LISTS.find((list) => list.key === key) ?? null;
}
