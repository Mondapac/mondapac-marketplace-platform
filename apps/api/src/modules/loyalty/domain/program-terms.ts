import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { ActivityTerms } from './activities';
import type { Reward } from './rewards';

// The published terms of the points program (marketing plan section 10). A rate is hundredths of a
// point per major unit of the Market's currency: 150 is 1.5 points.

export const MAX_RATE = 1000;
export const MAX_RATE_ROWS = 20;

/** The rates of one range of order amounts, from `fromMinor` up to the next row that is on. */
export interface RateRow {
  readonly fromMinor: bigint;
  readonly on: boolean;
  /** For a buyer without a plan, or on a plan without a rate of its own. */
  readonly base: number;
  /** By plan id: a plan's key is unique only inside its program. */
  readonly plans: ReadonlyMap<string, number>;
}

export interface ProgramTerms {
  readonly version: number;
  readonly currency: string;
  readonly effectiveFrom: Temporal.Instant;
  readonly rows: readonly RateRow[];
  /** Points beside those of a purchase; null: none. */
  readonly activities: ActivityTerms | null;
}

/** What buyers are promised: how points are earned, what they buy and how long they stay. */
export interface ProgramPromise<R = Reward> {
  readonly rows: readonly RateRow[];
  readonly rewards: readonly R[];
  /** Points end after this many months without a purchase. */
  readonly expiryMonths: number;
  readonly activities: ActivityTerms | null;
}

/** One published version, whole. Only `cancelledAt` can still come, once, before it starts. */
export interface ProgramVersion extends ProgramTerms, ProgramPromise {
  readonly rows: readonly RateRow[];
  /** It takes something away from buyers, so it was published with the notice time (R20). */
  readonly worse: boolean;
  readonly publishedAt: Temporal.Instant;
  readonly publishedBy: Id<'Account'>;
  readonly cancelledAt: Temporal.Instant | null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isRate = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_RATE;

/** The rows of a stored version, or null when they are not what this code understands. */
export function parseRateRows(rates: unknown): readonly RateRow[] | null {
  if (!isObject(rates) || !Array.isArray(rates.rows)) return null;
  if (rates.rows.length === 0 || rates.rows.length > MAX_RATE_ROWS) return null;
  const rows: RateRow[] = [];
  for (const row of rates.rows as unknown[]) {
    if (!isObject(row) || !isObject(row.plans) || typeof row.on !== 'boolean') return null;
    if (!Number.isSafeInteger(row.fromMinor) || !isRate(row.base)) return null;
    const plans = Object.entries(row.plans);
    if (!plans.every(([, rate]) => isRate(rate))) return null;
    const fromMinor = BigInt(row.fromMinor as number);
    const above = rows.at(-1);
    // The first row starts at nothing and is on, so every order has a rate; then strictly rising.
    if (above === undefined ? fromMinor !== 0n || !row.on : fromMinor <= above.fromMinor) {
      return null;
    }
    rows.push({
      fromMinor,
      on: row.on,
      base: row.base,
      plans: new Map(plans as [string, number][]),
    });
  }
  return rows;
}

/** The rate of a whole order: its range by the amount of its goods, then the buyer's plan. */
export function rateFor(
  terms: Pick<ProgramTerms, 'rows'>,
  goods: bigint,
  planId: string | null,
): number {
  const row = terms.rows.filter((entry) => entry.on && entry.fromMinor <= goods).at(-1);
  if (row === undefined) return 0;
  return (planId === null ? undefined : row.plans.get(planId)) ?? row.base;
}

/** The rows as they are stored, and as {@link parseRateRows} reads them. */
export const rateRowsJson = (rows: readonly RateRow[]) => ({
  rows: rows.map(({ fromMinor, on, base, plans }) => ({
    fromMinor: Number(fromMinor),
    on,
    base,
    plans: Object.fromEntries(plans),
  })),
});
