import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SalesBackfillKind } from '../report-facts-sync';

/** The kind of the ledger history backfill (dashboards v2, phase 1, PR 4). */
export const LEDGER_BACKFILL_KIND = 'ledger';
/** The kind of the delivery cost backfill (delivery cost report, PR 1.3). */
export const DELIVERY_COSTS_BACKFILL_KIND = 'delivery-costs';
/** The kind of the discount use backfill (marketing plan PR 0.8). */
export const DISCOUNT_USES_BACKFILL_KIND = 'discount-uses';
/** The kinds of the net revenue backfills (net revenue, PR 2.2): the orders, then the credits. */
export const NET_REVENUE_BACKFILL_KIND = 'net-revenue';
export const REFERRAL_CREDITS_BACKFILL_KIND = 'referral-credits';
export const ADMIN_CREDITS_BACKFILL_KIND = 'admin-credits';
export const POINTS_CREDITS_BACKFILL_KIND = 'points-credits';
/** The kinds of the passes for Mondapac's own tax (tax section, PR 2.2): Stripe's fees, courier invoices. */
export const FEE_CHARGES_BACKFILL_KIND = 'fee-charges';
export const INVOICE_TAX_BACKFILL_KIND = 'invoice-tax';
/** The backfills that start when they are deployed, each with its own row and window end. */
export type OwnBackfillKind =
  | typeof LEDGER_BACKFILL_KIND
  | typeof DELIVERY_COSTS_BACKFILL_KIND
  | typeof DISCOUNT_USES_BACKFILL_KIND
  | typeof NET_REVENUE_BACKFILL_KIND
  | typeof REFERRAL_CREDITS_BACKFILL_KIND
  | typeof ADMIN_CREDITS_BACKFILL_KIND
  | typeof POINTS_CREDITS_BACKFILL_KIND
  | typeof FEE_CHARGES_BACKFILL_KIND
  | typeof INVOICE_TAX_BACKFILL_KIND;
export type BackfillKind = SalesBackfillKind | OwnBackfillKind;

/** Where the history backfill of one kind of fact stands in one Market. */
export interface BackfillProgress<K extends BackfillKind = SalesBackfillKind> {
  readonly kind: K;
  /**
   * The window's end, fixed when the backfill started; later facts come from the worker. The
   * `delivery` pass reads reporting's own rows instead and does not use it; on a Market whose
   * backfill started before that pass existed, its row is added later with its own `until`.
   */
  readonly until: Temporal.Instant;
  /** The id cursor of the last page written; null before the first. */
  readonly after: string | null;
  readonly pages: number;
  readonly failedFacts: number;
  readonly finishedAt: Temporal.Instant | null;
}

/**
 * Whether a report may show figures of the facts some passes bring in: `failed` when one of them could not
 * read a fact, `running` while one has not finished (or not started), else `complete`.
 */
export type BackfillHistory = 'complete' | 'running' | 'failed';

/** What one written page moves the progress to. */
export interface BackfillStep {
  readonly after: string | null;
  readonly pages: number;
  readonly failedFacts: number;
  readonly finished: boolean;
}

/**
 * The backfill's progress (table `reporting.backfill_progress`). Every method runs inside the
 * caller's unit and is scoped to its Market.
 */
export interface BackfillProgressStore {
  /**
   * The progress of every kind, in the order of `SALES_BACKFILL_KINDS`. A kind with none yet is started
   * with `until`, all in one unit so every kind shares one window end (a concurrent start keeps the
   * first). Once every kind has a row it only reads.
   */
  startAll(market: MarketContext, until: Temporal.Instant): Promise<readonly BackfillProgress[]>;
  /**
   * The progress of a backfill with a row of its own, started with `until` when it has none (a
   * concurrent start keeps the first). Its window end is its own: it starts when it is deployed,
   * not with the sales backfill.
   */
  startOwn<K extends OwnBackfillKind>(
    market: MarketContext,
    kind: K,
    until: Temporal.Instant,
  ): Promise<BackfillProgress<K>>;
  /** The kinds among `kinds` whose backfill has reached its end; one never started has not. */
  finishedOf(
    market: MarketContext,
    kinds: readonly BackfillKind[],
  ): Promise<readonly BackfillKind[]>;
  /** What the passes of `kinds` say together of the history. */
  historyOf(market: MarketContext, kinds: readonly BackfillKind[]): Promise<BackfillHistory>;
  /**
   * Moves the progress on from `from` to `to`, only while it is still at `from` and unfinished: a
   * late overlapping run that wrote the same page finds it moved and stops. Null when it had moved.
   */
  advance<K extends BackfillKind>(
    market: MarketContext,
    from: BackfillProgress<K>,
    to: BackfillStep,
  ): Promise<BackfillProgress<K> | null>;
}

export const BACKFILL_PROGRESS_STORE = Symbol('reporting.BackfillProgressStore');
