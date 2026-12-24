import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import { MAX_PAGED_ROWS } from '../../../platform/list-query';
import { DELIVERY_COST_STATUSES } from '../domain/delivery-cost';
import {
  DELIVERY_LIST_METHODS,
  DELIVERY_SORT_KEYS,
  DELIVERY_TABS,
  FREE_DELIVERY_FILTERS,
  NOT_RECORDED,
  type DeliveryCursor,
  type DeliveryListFilter,
  type DeliverySort,
} from '../domain/delivery-list';
import { marketDayOf, type MarketDay } from '../domain/facts';
import { marketDayFrom } from '../domain/period';

// The query of the Deliveries list and of its export, checked whole: every wrong value is named.

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;
const SEARCH = { min: 2, max: 80 };
const FLEET = /^[a-z][a-z0-9_]{0,31}$/;
const STATE = /^[A-Z0-9]{1,3}$/;

export const DELIVERY_FILTER_KEYS = [
  'tab',
  'q',
  'search',
  'deliveryMethod',
  'fleet',
  'courier',
  'state',
  'freeDelivery',
  'costStatus',
  'sellerId',
  'from',
  'to',
] as const;
export const DELIVERY_PAGING_KEYS = [
  'page',
  'pageSize',
  'cursor',
  'limit',
  'sort',
  'direction',
] as const;

/** `page`, `pageSize` and `limit` as numbers, everything else as the caller sent it. */
export type DeliveryListInput = Readonly<
  Partial<
    Record<(typeof DELIVERY_FILTER_KEYS)[number] | (typeof DELIVERY_PAGING_KEYS)[number], unknown>
  >
>;

export interface FieldRefusal {
  readonly path: string;
  readonly code: string;
}
export interface DeliveryQueryRefused {
  readonly code: 'validation.failed';
  readonly fields: readonly FieldRefusal[];
}

/** The filter as asked: what its owners must resolve first is still text. */
export interface DeliverySelection {
  readonly filter: Omit<DeliveryListFilter, 'within' | 'parties'>;
  /** An order reference as typed. */
  readonly reference: string | null;
  /** A part of a customer's or a store's name. PERSONAL DATA: never logged. */
  readonly search: string | null;
}

export type DeliveryPaging =
  | {
      readonly kind: 'pages';
      readonly page: number;
      readonly pageSize: number;
      readonly sort: DeliverySort;
    }
  | {
      readonly kind: 'prev-next';
      readonly after: DeliveryCursor | null;
      readonly limit: number;
    };

/** `<paid-at ms>.<seller order id>`: opaque to callers, checked on the way in. */
export const encodeDeliveryCursor = (
  row: Pick<DeliveryCursor, 'paidAt' | 'sellerOrderId'>,
): string => `${row.paidAt.epochMilliseconds}.${row.sellerOrderId}`;

function decodeCursor(value: unknown, zone: string): DeliveryCursor | null {
  const match = typeof value === 'string' ? /^([0-9]{1,15})\.([0-9a-f-]{36})$/.exec(value) : null;
  const id = match === null ? null : parseId<'SellerOrder'>(match[2]!);
  if (match === null || id === null || !id.ok) return null;
  const paidAt = Temporal.Instant.fromEpochMilliseconds(Number(match[1]));
  return { paidAt, paidDay: marketDayOf(paidAt, zone), sellerOrderId: id.value };
}

/** Reads the values of one query and collects what is wrong with them. */
class Fields {
  readonly refused: FieldRefusal[] = [];

  constructor(private readonly input: Readonly<Record<string, unknown>>) {}

  refuse(path: string, code: string): null {
    this.refused.push({ path, code });
    return null;
  }

  /** The value when it is given and `read` accepts it; null when it is absent or refused. */
  read<T>(path: string, code: string, read: (value: unknown) => T | null): T | null {
    const value = this.input[path];
    return value === undefined ? null : (read(value) ?? this.refuse(path, code));
  }

  oneOf<T extends string>(path: string, list: readonly T[]): T | null {
    return this.read(path, 'value', (value) => list.find((item) => item === value) ?? null);
  }

  matching(path: string, form: RegExp): string | null {
    return this.read(path, 'format', (value) =>
      typeof value === 'string' && (value === NOT_RECORDED || form.test(value)) ? value : null,
    );
  }

  whole(path: string, max: number): number | null {
    return this.read(path, 'range', (value) =>
      typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= max
        ? value
        : null,
    );
  }

  day(path: string): MarketDay | null {
    return this.read(path, 'format', marketDayFrom);
  }
}

/** The filter of the list or of its export; the paging keys are not looked at. */
export function parseDeliverySelection(
  input: DeliveryListInput,
): Result<DeliverySelection, DeliveryQueryRefused> {
  const fields = new Fields(input);
  const q = fields.read('q', 'format', (value) => {
    const text = typeof value === 'string' ? value.trim() : '';
    return text.length === 0 || text.length > 40 ? null : text;
  });
  const id = q === null ? null : parseId(q.toLowerCase());
  const from = fields.day('from');
  const to = fields.day('to');
  if (from !== null && to !== null && from > to) fields.refuse('from', 'after-to');
  const fleet = fields.matching('fleet', FLEET);
  if (fleet === NOT_RECORDED) fields.refuse('fleet', 'format');
  const selection: DeliverySelection = {
    filter: {
      tab: fields.oneOf('tab', DELIVERY_TABS) ?? 'all',
      id: id !== null && id.ok ? id.value : null,
      deliveryMethod: fields.oneOf('deliveryMethod', DELIVERY_LIST_METHODS),
      fleet,
      courier: fields.matching('courier', FLEET),
      state: fields.matching('state', STATE),
      freeDelivery: fields.oneOf('freeDelivery', FREE_DELIVERY_FILTERS),
      costStatus: fields.oneOf('costStatus', DELIVERY_COST_STATUSES),
      sellerId: fields.read('sellerId', 'format', (value): Id<'Seller'> | null => {
        const parsed = typeof value === 'string' ? parseId<'Seller'>(value) : null;
        return parsed !== null && parsed.ok ? parsed.value : null;
      }),
      from,
      to,
    },
    reference: id !== null && !id.ok ? q : null,
    search: fields.read('search', 'length', (value) => {
      const text = typeof value === 'string' ? value.trim() : '';
      const { length } = [...text];
      return length >= SEARCH.min && length <= SEARCH.max ? text : null;
    }),
  };
  return fields.refused.length === 0
    ? ok(selection)
    : err({ code: 'validation.failed', fields: fields.refused });
}

/** Page numbers, or Previous/Next (`cursor`, `limit`), which also reaches rows past 10,000. */
export function parseDeliveryPaging(
  input: DeliveryListInput,
  zone: string,
): Result<DeliveryPaging, DeliveryQueryRefused> {
  const fields = new Fields(input);
  let paging: DeliveryPaging;
  if (input.cursor !== undefined || input.limit !== undefined) {
    for (const path of ['page', 'pageSize', 'sort', 'direction'] as const) {
      if (input[path] !== undefined) fields.refuse(path, 'with-cursor');
    }
    paging = {
      kind: 'prev-next',
      after: fields.read('cursor', 'format', (value) => decodeCursor(value, zone)),
      limit: fields.whole('limit', MAX_PAGE_SIZE) ?? DEFAULT_PAGE_SIZE,
    };
  } else {
    const page = fields.whole('page', MAX_PAGED_ROWS) ?? 1;
    const pageSize = fields.whole('pageSize', MAX_PAGE_SIZE) ?? DEFAULT_PAGE_SIZE;
    if (page * pageSize > MAX_PAGED_ROWS) fields.refuse('page', 'too-deep');
    paging = {
      kind: 'pages',
      page,
      pageSize,
      sort: {
        key: fields.oneOf('sort', DELIVERY_SORT_KEYS) ?? 'paid',
        direction: fields.oneOf('direction', ['asc', 'desc'] as const) ?? 'desc',
      },
    };
  }
  return fields.refused.length === 0
    ? ok(paging)
    : err({ code: 'validation.failed', fields: fields.refused });
}
