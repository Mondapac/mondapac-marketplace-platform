import { Temporal } from '@mondapac/shared-kernel';
import { parseMarketDay, type MarketDay } from './facts';
import {
  ownTaxSupplyTotals,
  type OwnTaxCostGroup,
  type OwnTaxSupply,
  type OwnTaxSupplyGroup,
} from './own-tax';
import type { DayRange } from './period';

// The card "Mondapac's GST" of Analytics > Tax: what the records of the platform say Mondapac owes. It
// is an estimate, never a tax return. A figure is shown only where the tax adviser has answered, and a
// tax that nobody recorded is said to be missing, never taken as 0.

/** What the tax adviser has to have confirmed before a row shows its tax (ADR-0073 decision 4). */
export const OWN_TAX_TOPICS = [
  'own-registration',
  'accounting-method',
  'commission',
  'delivery',
  'costs',
] as const;
export type OwnTaxTopic = (typeof OWN_TAX_TOPICS)[number];

/** Mondapac's recorded status from a day on, until the next one starts. */
export interface OwnRegistration {
  readonly registered: boolean;
  readonly from: MarketDay;
}

/** The days of a range on which one status held. */
export interface OwnStatusSpan extends DayRange {
  readonly registered: boolean;
  /** When the status started; it can lie before the range. */
  readonly since: MarketDay;
}

/**
 * The recorded statuses of a range, oldest first (`registrations` is too). The days before the first
 * record are in none of them: nobody said what Mondapac was then.
 */
export function statusSpans(
  registrations: readonly OwnRegistration[],
  range: DayRange,
): readonly OwnStatusSpan[] {
  return registrations.flatMap(({ registered, from: since }, index) => {
    const next = registrations[index + 1]?.from;
    if (since > range.to || (next !== undefined && next <= range.from)) return [];
    const from = since > range.from ? since : range.from;
    const to = next !== undefined && next <= range.to ? dayBefore(next) : range.to;
    return [{ registered, since, from, to }];
  });
}

const dayBefore = (day: MarketDay): MarketDay =>
  parseMarketDay(Temporal.PlainDate.from(day).subtract({ days: 1 }).toString());

export const OWN_TAX_ROWS = ['commission', 'delivery', 'courier-invoices', 'fees'] as const;
export type OwnTaxRowId = (typeof OWN_TAX_ROWS)[number];

/** The adviser's answer each row waits for, beside the two that every row waits for. */
const ROW_TOPIC = {
  commission: 'commission',
  delivery: 'delivery',
  'courier-invoices': 'costs',
  fees: 'costs',
} as const satisfies Record<OwnTaxRowId, OwnTaxTopic>;
const EVERY_ROW: readonly OwnTaxTopic[] = ['own-registration', 'accounting-method'];

/** One row of the table. Costs are below zero, and what was given back is taken off. */
export interface OwnTaxRow {
  readonly id: OwnTaxRowId;
  /** Without tax, of the documents whose tax is on record. */
  readonly net: bigint;
  /** Null while the row waits for the adviser, or when no document of it has a tax on record. */
  readonly tax: bigint | null;
  readonly waitsForAdviser: boolean;
  /** The documents whose tax nobody recorded, left out of both amounts. */
  readonly missing: number;
}

export interface OwnTaxFigures {
  readonly rows: readonly OwnTaxRow[];
  /** Null when no row has a tax to add up. */
  readonly totals: {
    readonly collected: bigint;
    readonly paid: bigint;
    /** Below zero: a refund is due. */
    readonly toPay: bigint;
  } | null;
  /** Something is left out: the totals are "so far". */
  readonly incomplete: boolean;
  /** Rows that wait for the adviser. */
  readonly waiting: number;
  /** Paid orders of which Stripe's fees are not all known. */
  readonly ordersWithUnknownFees: number;
  /** Fees taken in another currency: they are not in the amounts. */
  readonly feesInOtherCurrencies: number;
}

export interface OwnTaxInput {
  readonly currency: string;
  /** Of the whole range, and of its registered days only. */
  readonly supplies: readonly OwnTaxSupplyGroup[];
  readonly suppliesWhileRegistered: readonly OwnTaxSupplyGroup[];
  /** Of the registered days only: a cost from before is not claimed. */
  readonly costs: readonly OwnTaxCostGroup[];
  readonly ordersWithUnknownFees: number;
  readonly openTopics: ReadonlySet<OwnTaxTopic>;
}

const isRefund = (supply: OwnTaxSupply) => supply.endsWith('-refund');

/**
 * What counts of the supplies. The status frozen on the order decides, for a sale and for its refund: a
 * refund of an order from before the registration takes no tax off. Without one, a sale counts on a day
 * on which Mondapac was registered; its refund has a day of its own, so it cannot be told.
 */
function countedSupplies(input: OwnTaxInput): readonly OwnTaxSupplyGroup[] {
  return [
    ...input.supplies.flatMap((group) => {
      if (group.status === 'registered') return [group];
      return group.status === 'unknown' && isRefund(group.supply)
        ? [{ ...group, tax: 0n, taxRecorded: false }]
        : [];
    }),
    ...input.suppliesWhileRegistered.filter(
      ({ status, supply }) => status === 'unknown' && !isRefund(supply),
    ),
  ];
}

/** The table and its totals, for a range in which Mondapac was registered. */
export function ownTaxFigures(input: OwnTaxInput): OwnTaxFigures {
  const { currency, costs, openTopics, ordersWithUnknownFees } = input;
  const totals = ownTaxSupplyTotals(countedSupplies(input));
  const row = (id: OwnTaxRowId, net: bigint, tax: bigint, items: number, missing: number) => {
    const waitsForAdviser = [...EVERY_ROW, ROW_TOPIC[id]].some((topic) => !openTopics.has(topic));
    const isKnown = missing === 0 || missing < items;
    return { id, net, tax: waitsForAdviser || !isKnown ? null : tax, waitsForAdviser, missing };
  };
  const supplied = (id: 'commission' | 'delivery'): OwnTaxRow => {
    const [sold, back] = [totals[id], totals[`${id}-refund`]];
    return row(
      id,
      sold.net - sold.missing.net - (back.net - back.missing.net),
      sold.tax - back.tax,
      sold.items + back.items,
      sold.missing.items + back.missing.items,
    );
  };
  const bought = (id: 'courier-invoices' | 'fees'): OwnTaxRow => {
    const of = costs.filter(
      (group) =>
        group.currency === currency && (group.cost === 'courier-invoice') === (id !== 'fees'),
    );
    const sum = (read: (group: OwnTaxCostGroup) => bigint) =>
      of.reduce((all, group) => all + read(group), 0n);
    const count = (read: (group: OwnTaxCostGroup) => number) =>
      of.reduce((all, group) => all + read(group), 0);
    const tax = sum((group) => group.tax);
    return row(
      id,
      -(sum((group) => group.amount - group.withoutTax.amount) - tax),
      -tax,
      count((group) => group.documents),
      count((group) => group.withoutTax.documents),
    );
  };
  const rows = [
    supplied('commission'),
    supplied('delivery'),
    bought('courier-invoices'),
    bought('fees'),
  ];
  const taxOf = (...ids: OwnTaxRowId[]) =>
    rows.reduce((all, { id, tax }) => all + (ids.includes(id) ? (tax ?? 0n) : 0n), 0n);
  const collected = taxOf('commission', 'delivery');
  const paid = -taxOf('courier-invoices', 'fees');
  const waiting = rows.filter(({ waitsForAdviser }) => waitsForAdviser).length;
  const feesInOtherCurrencies = costs.reduce(
    (all, group) => all + (group.currency === currency ? 0 : group.documents),
    0,
  );
  return {
    rows,
    totals: rows.every(({ tax }) => tax === null)
      ? null
      : { collected, paid, toPay: collected - paid },
    incomplete:
      waiting > 0 ||
      rows.some(({ missing }) => missing > 0) ||
      ordersWithUnknownFees > 0 ||
      feesInOtherCurrencies > 0,
    waiting,
    ordersWithUnknownFees,
    feesInOtherCurrencies,
  };
}

/** The limit from which a business must register, and the share of it that warns (a law and tax rule). */
export interface RegistrationLimit {
  readonly thresholdMinor: number;
  readonly warnFromPercent: number;
}

/** What Mondapac earned in 12 months beside the limit to register. */
export interface OwnIncome {
  /** Commission and delivery without tax, before refunds, whatever the status was. */
  readonly income: bigint;
  /** What was given back of it: beside the income, never taken off. */
  readonly refunded: bigint;
  /** Null: the Market has no such limit. */
  readonly limit: bigint | null;
  readonly state: 'below' | 'near' | 'over' | null;
}

export function ownIncomeOf(
  supplies: readonly OwnTaxSupplyGroup[],
  limit: RegistrationLimit | null,
): OwnIncome {
  const sum = (refunds: boolean) =>
    supplies.reduce((all, { supply, net }) => (isRefund(supply) === refunds ? all + net : all), 0n);
  const income = sum(false);
  const base = { income, refunded: sum(true) };
  if (limit === null) return { ...base, limit: null, state: null };
  const threshold = BigInt(limit.thresholdMinor);
  return {
    ...base,
    limit: threshold,
    state:
      income >= threshold
        ? 'over'
        : income * 100n >= threshold * BigInt(limit.warnFromPercent)
          ? 'near'
          : 'below',
  };
}

/** What the card says of a period. */
export type OwnTaxReport =
  /** Nobody recorded whether Mondapac was registered at the end of the period. */
  | { readonly status: 'unknown' }
  /** The records of older orders are not all in: no figure. */
  | {
      readonly status: 'registered' | 'not-registered';
      readonly history: 'running' | 'failed';
    }
  | {
      readonly status: 'registered';
      readonly history: 'complete';
      /** The first registered day of the period's first span, which can lie before the period. */
      readonly since: MarketDay;
      /** The days that count, when they are not the whole period. */
      readonly counted: readonly DayRange[] | null;
      readonly figures: OwnTaxFigures;
    }
  | {
      readonly status: 'not-registered';
      readonly history: 'complete';
      /** Of the 12 months until today, whatever the period: `days`. */
      readonly income: OwnIncome;
      readonly days: DayRange;
    };
