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

/**
 * Whether the tax inside a cost is claimed back (the law and tax rule `own-tax-costs`). Null: the Market
 * has no such rule, so nobody can say.
 */
export type OwnCostClaim = 'claimed' | 'not-claimed' | null;
export interface OwnCostClaims {
  readonly courierInvoices: OwnCostClaim;
  readonly cardFees: OwnCostClaim;
}
/** The rule from a day on, until the next one starts. */
export interface OwnCostClaimsFrom extends OwnCostClaims {
  /** Null: from the beginning. */
  readonly from: MarketDay | null;
}

/** The days on which one choice held. */
export interface OwnCostDays extends OwnCostClaims {
  readonly days: readonly DayRange[];
}

/**
 * The days of the spans by the choice that held on each: a cost keeps the choice of its own day. A
 * change counts from the whole day it started on. `timeline` is the oldest first and begins with a null
 * `from`; of two changes on one day the last counts. Days with the same choice stay together.
 */
export function ownCostDays(
  timeline: readonly OwnCostClaimsFrom[],
  spans: readonly DayRange[],
): readonly OwnCostDays[] {
  const byChoice = new Map<string, OwnCostClaims & { readonly days: DayRange[] }>();
  timeline.forEach(({ from: since, courierInvoices, cardFees }, index) => {
    const next = timeline[index + 1]?.from ?? null;
    for (const span of spans) {
      const from = since !== null && since > span.from ? since : span.from;
      const to = next !== null && next <= span.to ? dayBefore(next) : span.to;
      if (from > to) continue;
      const key = `${courierInvoices} ${cardFees}`;
      const same = byChoice.get(key) ?? { courierInvoices, cardFees, days: [] };
      same.days.push({ from, to });
      byChoice.set(key, same);
    }
  });
  return [...byChoice.values()];
}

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
  /** Without tax, of the documents whose tax is on record. Null whenever `tax` is. */
  readonly net: bigint | null;
  /** Null while the row waits for the adviser, or when no document of it has a tax on record. */
  readonly tax: bigint | null;
  readonly waitsForAdviser: boolean;
  /** All documents of the row in the Market's currency, with those in `missing`. */
  readonly documents: number;
  /** The documents whose tax nobody recorded, left out of both amounts. */
  readonly missing: number;
  /** The costs whose tax is not claimed back: they are in `net` in full, and in `tax` as 0. */
  readonly notClaimed: number;
}

/** The two sides of the totals, with the rows of each. */
const SIDES = {
  collected: ['commission', 'delivery'],
  paid: ['courier-invoices', 'fees'],
} as const satisfies Record<string, readonly OwnTaxRowId[]>;
export const OWN_TAX_SIDES = ['collected', 'paid'] as const satisfies (keyof typeof SIDES)[];
export type OwnTaxSide = (typeof OWN_TAX_SIDES)[number];
const isOf = (side: OwnTaxSide, id: OwnTaxRowId) =>
  (SIDES[side] as readonly OwnTaxRowId[]).includes(id);

/**
 * Each side is null when nothing of it is known. A row without documents, or with only costs whose tax
 * is not claimed, is a 0, but not while another part of its side is unknown.
 */
export interface OwnTaxTotals {
  readonly collected: bigint | null;
  readonly paid: bigint | null;
  /**
   * Below zero: a refund is due. Null while a side is not known, and while a refund would come out with
   * a row still unknown or a sale without its tax: Mondapac would claim back what it may owe.
   */
  readonly toPay: bigint | null;
}

export interface OwnTaxFigures {
  readonly rows: readonly OwnTaxRow[];
  /** Null when no row has a tax to add up. */
  readonly totals: OwnTaxTotals | null;
  /** Something is left out: the totals are "so far". */
  readonly incomplete: boolean;
  /** Rows that wait for the adviser. */
  readonly waiting: number;
  /** The sides of the totals with such a row. */
  readonly waitingSides: readonly OwnTaxSide[];
  /** Paid orders of which Stripe's fees are not all known; 0 while the tax in fees is not claimed. */
  readonly ordersWithUnknownFees: number;
  /** Fees taken in another currency: they are not in the amounts. Only of those claimed back. */
  readonly feesInOtherCurrencies: number;
  /** Those not claimed back: the tax lacks nothing, but no amount holds their cost. */
  readonly notClaimedInOtherCurrencies: number;
  /**
   * The tax saved on deliveries of orders placed while Mondapac was not registered, or nobody knows it,
   * less what refunds gave back: whether it is owed is a question for the adviser, so it is in no total.
   */
  readonly deliveryTaxWhileNotRegistered: bigint;
}

/** The costs of the days on which one choice held. */
export interface OwnTaxCosts extends OwnCostClaims {
  readonly groups: readonly OwnTaxCostGroup[];
}

export interface OwnTaxInput {
  readonly currency: string;
  /** Of the whole range, and of its registered days only. */
  readonly supplies: readonly OwnTaxSupplyGroup[];
  readonly suppliesWhileRegistered: readonly OwnTaxSupplyGroup[];
  /** Of the registered days only: a cost from before is not claimed. */
  readonly costs: readonly OwnTaxCosts[];
  readonly ordersWithUnknownFees: number;
  readonly openTopics: ReadonlySet<OwnTaxTopic>;
}

export const isRefund = (supply: OwnTaxSupply) => supply.endsWith('-refund');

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

/**
 * The saved delivery tax that no row counts: of orders placed while Mondapac was not registered, less
 * what refunds gave back, and of sales without a status outside the registered days.
 */
const deliveryTaxWhileNotRegistered = (
  supplies: readonly OwnTaxSupplyGroup[],
  whileRegistered: readonly OwnTaxSupplyGroup[],
): bigint => {
  const taxOf = (
    groups: readonly OwnTaxSupplyGroup[],
    supply: OwnTaxSupply,
    status: OwnTaxSupplyGroup['status'],
  ) =>
    groups.reduce(
      (all, group) => (group.supply === supply && group.status === status ? all + group.tax : all),
      0n,
    );
  return (
    taxOf(supplies, 'delivery', 'not-registered') -
    taxOf(supplies, 'delivery-refund', 'not-registered') +
    taxOf(supplies, 'delivery', 'unknown') -
    taxOf(whileRegistered, 'delivery', 'unknown')
  );
};

/**
 * Whether a range in which Mondapac was not registered has figures all the same: refunds of orders from
 * while it was, or of orders nobody knows it of, or a delivery tax that was charged.
 */
export const hasFiguresWhileNotRegistered = (supplies: readonly OwnTaxSupplyGroup[]): boolean =>
  supplies.some(
    ({ status, supply }) => status === 'registered' || (status === 'unknown' && isRefund(supply)),
  ) || deliveryTaxWhileNotRegistered(supplies, []) !== 0n;

/** A cost as the rule of its day counts it. */
interface CountedCost {
  readonly row: 'courier-invoices' | 'fees';
  readonly currency: string;
  readonly documents: number;
  readonly net: bigint;
  readonly tax: bigint;
  readonly missing: number;
  readonly notClaimed: number;
}

function countedCosts(costs: readonly OwnTaxCosts[]): readonly CountedCost[] {
  return costs.flatMap(({ courierInvoices, cardFees, groups }) =>
    groups.map(({ cost, currency, documents, amount, tax, withoutTax }) => {
      const isInvoice = cost === 'courier-invoice';
      const claim = isInvoice ? courierInvoices : cardFees;
      const counted = {
        row: isInvoice ? 'courier-invoices' : 'fees',
        currency,
        documents,
      } as const;
      if (claim === 'not-claimed') {
        // The whole amount is a cost, whatever tax it states: none of it can be missing.
        return { ...counted, net: amount, tax: 0n, missing: 0, notClaimed: documents };
      }
      if (claim === null)
        return { ...counted, net: 0n, tax: 0n, missing: documents, notClaimed: 0 };
      const net = amount - withoutTax.amount - tax;
      return { ...counted, net, tax, missing: withoutTax.documents, notClaimed: 0 };
    }),
  );
}

/**
 * The table and its totals. For a range without a registered day, `suppliesWhileRegistered` and `costs`
 * are empty.
 */
export function ownTaxFigures(input: OwnTaxInput): OwnTaxFigures {
  const { currency, openTopics, ordersWithUnknownFees } = input;
  const costs = countedCosts(input.costs);
  const totals = ownTaxSupplyTotals(countedSupplies(input));
  const row = (
    id: OwnTaxRowId,
    net: bigint,
    tax: bigint,
    items: number,
    missing: number,
    notClaimed = 0,
  ) => {
    const waitsForAdviser = [...EVERY_ROW, ROW_TOPIC[id]].some((topic) => !openTopics.has(topic));
    // A cost that is not claimed says nothing of the tax in the others.
    const isKnown = missing === 0 || missing + notClaimed < items;
    const known = waitsForAdviser || !isKnown ? { net: null, tax: null } : { net, tax };
    return { id, ...known, waitsForAdviser, documents: items, missing, notClaimed };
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
    const of = costs.filter((cost) => cost.currency === currency && cost.row === id);
    const sum = (read: (cost: CountedCost) => bigint) =>
      of.reduce((all, cost) => all + read(cost), 0n);
    const count = (read: (cost: CountedCost) => number) =>
      of.reduce((all, cost) => all + read(cost), 0);
    return row(
      id,
      -sum(({ net }) => net),
      -sum(({ tax }) => tax),
      count(({ documents }) => documents),
      count(({ missing }) => missing),
      count(({ notClaimed }) => notClaimed),
    );
  };
  const rows = [
    supplied('commission'),
    supplied('delivery'),
    bought('courier-invoices'),
    bought('fees'),
  ];
  const charged = deliveryTaxWhileNotRegistered(input.supplies, input.suppliesWhileRegistered);
  const waiting = rows.filter(({ waitsForAdviser }) => waitsForAdviser).length;
  const foreign = costs.filter((cost) => cost.currency !== currency);
  const notClaimedInOtherCurrencies = foreign.reduce((all, cost) => all + cost.notClaimed, 0);
  const feesInOtherCurrencies =
    foreign.reduce((all, cost) => all + cost.documents, 0) - notClaimedInOtherCurrencies;
  return {
    rows,
    totals: ownTaxTotals(rows, ordersWithUnknownFees > 0 || feesInOtherCurrencies > 0),
    incomplete:
      waiting > 0 ||
      rows.some(({ missing }) => missing > 0) ||
      ordersWithUnknownFees > 0 ||
      feesInOtherCurrencies > 0 ||
      charged !== 0n,
    waiting,
    waitingSides: OWN_TAX_SIDES.filter((side) =>
      rows.some(({ id, waitsForAdviser }) => waitsForAdviser && isOf(side, id)),
    ),
    ordersWithUnknownFees,
    feesInOtherCurrencies,
    notClaimedInOtherCurrencies,
    deliveryTaxWhileNotRegistered: charged,
  };
}

/** `hasCostsInNoRow`: costs whose tax is claimed, but not known here. */
function ownTaxTotals(rows: readonly OwnTaxRow[], hasCostsInNoRow: boolean): OwnTaxTotals | null {
  const sumOf = (side: OwnTaxSide): bigint | null => {
    const own = rows.filter(({ id }) => isOf(side, id));
    const known = own.filter(({ tax }) => tax !== null);
    const lacksSome = known.length < own.length || (side === 'paid' && hasCostsInNoRow);
    if (lacksSome && known.every(({ documents, notClaimed }) => documents === notClaimed)) {
      return null;
    }
    return known.reduce((all, { tax }) => all + (tax ?? 0n), 0n);
  };
  const collected = sumOf('collected');
  const costs = sumOf('paid');
  if (collected === null && costs === null) return null;
  const paid = costs === null ? null : -costs;
  const toPay = collected === null || paid === null ? null : collected - paid;
  const isUnsure =
    toPay !== null &&
    toPay < 0n &&
    rows.some(({ id, tax, missing }) => tax === null || (missing > 0 && isOf('collected', id)));
  return { collected, paid, toPay: isUnsure ? null : toPay };
}

/** The limit from which a business must register, and the share of it that warns (a law and tax rule). */
export interface RegistrationLimit {
  readonly thresholdMinor: number;
  readonly warnFromPercent: number;
  /** What was refunded counts too, or is taken off the income first. */
  readonly refunds: 'not-subtracted' | 'subtracted';
}

/** What Mondapac earned in 12 months beside the limit to register. */
export interface OwnIncome {
  /**
   * Commission and delivery, whatever the status was. Without the tax while Mondapac was
   * registered; a tax charged while it was not (or nobody knows) is part of what it earned.
   */
  readonly income: bigint;
  /** What was given back of it. */
  readonly refunded: bigint;
  /** Whether `refunded` is off the income already: the law and tax rule says so. */
  readonly refundsTakenOff: boolean;
  /** Null: the Market has no such limit. */
  readonly limit: bigint | null;
  readonly state: 'below' | 'near' | 'over' | null;
}

export function ownIncomeOf(
  supplies: readonly OwnTaxSupplyGroup[],
  limit: RegistrationLimit | null,
): OwnIncome {
  const sum = (refunds: boolean) =>
    supplies.reduce((all, { supply, status, net, tax }) => {
      if (isRefund(supply) !== refunds) return all;
      return all + net + (status === 'registered' ? 0n : tax);
    }, 0n);
  const refunded = sum(true);
  const refundsTakenOff = limit?.refunds === 'subtracted';
  const income = sum(false) - (refundsTakenOff ? refunded : 0n);
  const base = { income, refunded, refundsTakenOff };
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
      /** Of the period: see {@link hasFiguresWhileNotRegistered}. */
      readonly figures: OwnTaxFigures | null;
    };
