import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { movesOn } from './delivery-costs-sync';
import {
  recordOrderNetRevenue,
  recordPlatformCredits,
  type OrderNetRevenueDependencies,
  type WriteFailures,
} from './order-net-revenue-sync';
import {
  ADMIN_CREDITS_BACKFILL_KIND,
  DELIVERY_COSTS_BACKFILL_KIND,
  FEE_CHARGES_BACKFILL_KIND,
  LEDGER_BACKFILL_KIND,
  NET_REVENUE_BACKFILL_KIND,
  POINTS_CREDITS_BACKFILL_KIND,
  REFERRAL_CREDITS_BACKFILL_KIND,
  type BackfillKind,
  type BackfillProgress,
  type BackfillProgressStore,
} from './ports/backfill-progress-store';
import type { PlatformCreditSource } from '../domain/order-net-revenue';
import type { SourceUnavailable, SourceWindow } from './ports/report-sources';

export interface NetRevenueBackfillDependencies extends OrderNetRevenueDependencies {
  readonly progress: BackfillProgressStore;
}

/** The name the logs carry (the job's name). */
const BACKFILL_JOB = 'reporting.backfill-net-revenue';
/** The most pages one run writes, over all its kinds: 2,000 orders. */
export const NET_REVENUE_BACKFILL_PAGES_PER_RUN = 20;
/** A run starts no new page after this long, on the injected clock (as the other backfills). */
export const NET_REVENUE_BACKFILL_BUDGET_MS = 60_000;

export interface NetRevenueBackfillLimits {
  readonly maxPages: number;
  readonly budgetMs: number;
}

const DEFAULT_LIMITS: NetRevenueBackfillLimits = {
  maxPages: NET_REVENUE_BACKFILL_PAGES_PER_RUN,
  budgetMs: NET_REVENUE_BACKFILL_BUDGET_MS,
};

export interface NetRevenueBackfillCounts {
  readonly orders: number;
  readonly credits: number;
  readonly failedFacts: number;
  readonly pages: number;
  /** Every kind has reached its end: only then may a total be shown. */
  readonly finished: boolean;
}

/** One page of a kind: what it wrote and where the owner's list goes on. */
interface PageWritten extends WriteFailures {
  readonly orders: number;
  readonly credits: number;
  readonly next: string | null;
}

/** The owner's list each kind of credit is read from. */
const CREDIT_SOURCES = {
  [REFERRAL_CREDITS_BACKFILL_KIND]: 'promotions',
  [ADMIN_CREDITS_BACKFILL_KIND]: 'wallet',
  [POINTS_CREDITS_BACKFILL_KIND]: 'wallet-points',
} as const satisfies Partial<Record<BackfillKind, PlatformCreditSource>>;

type BackfilledKind =
  typeof NET_REVENUE_BACKFILL_KIND | typeof FEE_CHARGES_BACKFILL_KIND | keyof typeof CREDIT_SOURCES;

/**
 * The kinds in the order they run, each with the backfills that must have ended before it starts.
 * An order adds up reporting's own sales, ledger and delivery facts, so its history comes after
 * theirs; the credits need nothing, and go first because they are few. The fees (tax section, PR 2.2)
 * are copied whenever an order is recorded, so their pass reads the orders once more, for those that
 * were recorded before the fees had a table.
 */
export const NET_REVENUE_BACKFILLS: readonly {
  readonly kind: BackfilledKind;
  readonly after: readonly BackfillKind[];
}[] = [
  { kind: REFERRAL_CREDITS_BACKFILL_KIND, after: [] },
  { kind: ADMIN_CREDITS_BACKFILL_KIND, after: [] },
  { kind: POINTS_CREDITS_BACKFILL_KIND, after: [] },
  {
    kind: NET_REVENUE_BACKFILL_KIND,
    after: ['seller-orders', LEDGER_BACKFILL_KIND, DELIVERY_COSTS_BACKFILL_KIND],
  },
  { kind: FEE_CHARGES_BACKFILL_KIND, after: [NET_REVENUE_BACKFILL_KIND] },
];

async function writePage(
  deps: NetRevenueBackfillDependencies,
  context: CallContext,
  { kind, until, after }: BackfillProgress<BackfilledKind>,
): Promise<Result<PageWritten, SourceUnavailable>> {
  const window: SourceWindow = { from: null, to: until };
  if (kind === NET_REVENUE_BACKFILL_KIND || kind === FEE_CHARGES_BACKFILL_KIND) {
    const page = await deps.sources.ordersChanged(context, 'orders', window, after);
    if (!page.ok) return page;
    if (!movesOn(page.value.next, after)) return cursorStuck(kind);
    const written = await recordOrderNetRevenue(deps, context, page.value.items, BACKFILL_JOB);
    if (!written.ok) return written;
    const { orders, refused, transient } = written.value;
    return ok({ orders, credits: 0, refused, transient, next: page.value.next });
  }
  const readAt = deps.clock.now();
  const page = await deps.sources.creditsGiven(context, CREDIT_SOURCES[kind], window, after);
  if (!page.ok) return page;
  if (!movesOn(page.value.next, after)) return cursorStuck(kind);
  const reads = page.value.items.map((value) => ({ value, readAt }));
  const written = await recordPlatformCredits(deps, context, reads, BACKFILL_JOB);
  return ok({ orders: 0, ...written, next: page.value.next });
}

const cursorStuck = (kind: BackfilledKind) =>
  err<SourceUnavailable>({ code: 'reporting.source-unavailable', cause: `${kind} cursor` });

/**
 * The history backfill of net revenue (PR 2.2): every paid order and every credit given before the
 * moment its kind first started (its own `until` and cursor on `reporting.backfill_progress`), in
 * pages of the owner's list. What comes after `until` comes from the event worker.
 *
 * The cursor is saved after each page in its own unit, so a run that stops goes on from there.
 * Idempotent: an overlapping run writes one page again at most and then stops (`advance`), and a run
 * after the end only reads its rows. A failed read, a cursor that does not move on, or a fact that
 * failed for a reason that may pass stops that kind before its cursor moves; the other kinds still
 * run, and the first failure is answered. A refused fact is counted and passed over; deleting the
 * kind's progress row after the fix brings it in.
 */
export async function backfillNetRevenue(
  deps: NetRevenueBackfillDependencies,
  context: CallContext,
  limits: NetRevenueBackfillLimits = DEFAULT_LIMITS,
): Promise<Result<NetRevenueBackfillCounts, SourceUnavailable>> {
  const { market } = context;
  const startedAt = deps.clock.now();
  const total = { orders: 0, credits: 0, failedFacts: 0, pages: 0 };
  const outOfBudget = () =>
    total.pages >= limits.maxPages ||
    deps.clock.now().since(startedAt).total({ unit: 'milliseconds' }) >= limits.budgetMs;

  /** Whether the kind has reached its end. */
  const run = async (
    kind: BackfilledKind,
    after: readonly BackfillKind[],
  ): Promise<Result<boolean, SourceUnavailable>> => {
    const started = await deps.unitOfWork.run<
      BackfillProgress<BackfilledKind> | null,
      SourceUnavailable
    >(market, async () => {
      const ended = await deps.progress.finishedOf(market, after);
      if (ended.length < after.length) return ok(null);
      return ok(await deps.progress.startOwn(market, kind, startedAt));
    });
    if (!started.ok) return started;
    let progress = started.value;
    while (progress !== null && progress.finishedAt === null && !outOfBudget()) {
      const from: BackfillProgress<BackfilledKind> = progress;
      const page = await writePage(deps, context, from);
      if (!page.ok) return page;
      const { orders, credits, refused, transient, next } = page.value;
      total.orders += orders;
      total.credits += credits;
      total.failedFacts += refused;
      if (transient > 0) {
        return err({ code: 'reporting.source-unavailable', cause: `${kind} write` });
      }
      const saved = await deps.unitOfWork.run<
        BackfillProgress<BackfilledKind> | null,
        SourceUnavailable
      >(market, async () =>
        ok(
          await deps.progress.advance(market, from, {
            after: next ?? from.after,
            pages: from.pages + 1,
            failedFacts: from.failedFacts + refused,
            finished: next === null,
          }),
        ),
      );
      if (!saved.ok) return saved;
      total.pages += 1;
      // Null: another run moved the cursor on meanwhile; it carries on from there.
      progress = saved.value;
    }
    return ok(progress !== null && progress.finishedAt !== null);
  };

  let finished = true;
  let failure: SourceUnavailable | null = null;
  for (const { kind, after } of NET_REVENUE_BACKFILLS) {
    const ended = await run(kind, after);
    if (!ended.ok) failure ??= ended.error;
    finished = finished && ended.ok && ended.value;
  }
  return failure === null ? ok({ ...total, finished }) : err(failure);
}
