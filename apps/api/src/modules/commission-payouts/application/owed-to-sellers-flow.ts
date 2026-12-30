import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, MarketContext, Result } from '@mondapac/shared-kernel';
import { isPlatformAdminActor } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  neededBefore,
  owedToSellers,
  totalOwed,
  type OwedToSellers,
} from '../domain/owed-to-sellers';
import { nextPayoutRun } from './next-payout-run';
import type { CommissionPolicy } from './ports/commission-policy';
import type { MoneyToSellersReader } from './ports/money-to-sellers.reader';
import type { OwedToSellersReader } from './ports/owed-to-sellers.reader';

// What the platform owes its sellers now, and what the next payout run needs (accounting PR 2.1).
// Worked out from the books each time, never stored, so it cannot drift from them. Adding up a
// Market's whole ledger is slow once it is large (docs/design/data/commission-payouts.md 6.3), so
// admins who look within a minute of each other share one answer; it says when it was counted.

const logger = new Logger('OwedToSellers');

/** Adding up some millions of ledger rows takes seconds. */
export const OWED_TIMEOUT_MS = 20_000;
/** Slower than this, a stored total is due (FE-20261230-owed-to-sellers-snapshot). */
export const OWED_SLOW_MS = 1_500;
/** How long one answer is shared. */
export const OWED_KEPT_FOR = Temporal.Duration.from({ seconds: 60 });

export interface OwedToSellersDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reader: OwedToSellersReader;
  readonly looks: MoneyToSellersReader;
  readonly policy: Pick<CommissionPolicy, 'settings'>;
  readonly clock: Clock;
}

export interface OwedToSellersView extends OwedToSellers {
  readonly countedAt: Temporal.Instant;
  readonly currency: string;
  /** Ready, waiting, in payouts, held and blocked together. */
  readonly total: bigint;
  /** Null while no seller has a payout slot ahead. */
  readonly nextRun: {
    readonly at: Temporal.Instant;
    /** The Market day of the run. */
    readonly day: Temporal.PlainDate;
    /** An estimate: what is due by the end of that day, and the payouts ready to be sent. */
    readonly needed: bigint;
  } | null;
}

export type OwedToSellersFailure =
  { readonly code: 'access.denied' } | { readonly code: 'commission-payouts.unavailable' };

async function count(
  deps: OwedToSellersDependencies,
  market: MarketContext,
  { currency, timeZone }: { readonly currency: string; readonly timeZone: string },
): Promise<OwedToSellersView> {
  const now = deps.clock.now();
  const signal = AbortSignal.timeout(OWED_TIMEOUT_MS);
  const run = await deps.unitOfWork.run(
    market,
    async () => ok(await nextPayoutRun(deps.looks, market, timeZone, { now, signal })),
    { readOnly: true },
  );
  const started = performance.now();
  // Reads only; a statement that adds up in the database needs a read-write unit.
  const books = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.reader.books(market, currency, now)),
    { timeoutMs: OWED_TIMEOUT_MS },
  );
  if (!run.ok || !books.ok) throw new Error('the money owed to sellers cannot be read');
  const durationMs = Math.round(performance.now() - started);
  logger[durationMs > OWED_SLOW_MS ? 'warn' : 'log']({
    msg: 'commission-payouts.owed-to-sellers-counted',
    marketId: market.marketId,
    sellers: books.value.length,
    durationMs,
  });
  const owed = owedToSellers(books.value);
  const next = run.value;
  return {
    ...owed,
    countedAt: now,
    currency,
    total: totalOwed(owed),
    nextRun: next && {
      at: next.at,
      day: next.day,
      needed: neededBefore(
        books.value,
        next.day.add({ days: 1 }).toZonedDateTime(timeZone).toInstant(),
      ),
    },
  };
}

interface Kept {
  readonly answer: Promise<OwedToSellersView>;
  /** Null while it is being counted: a second admin waits for the same count. */
  countedAt: Temporal.Instant | null;
}

/** The last count of each Market in this process. It holds no seller, so every admin may share it. */
export class OwedToSellersCounts {
  readonly #kept = new Map<string, Kept>();

  read(
    deps: OwedToSellersDependencies,
    market: MarketContext,
    settings: { readonly currency: string; readonly timeZone: string },
  ): Promise<OwedToSellersView> {
    const key = JSON.stringify([market.marketId, market.tenantId]);
    const last = this.#kept.get(key);
    const isFresh =
      last !== undefined &&
      (last.countedAt === null ||
        Temporal.Instant.compare(last.countedAt.add(OWED_KEPT_FOR), deps.clock.now()) > 0);
    if (isFresh) return last.answer;
    const kept: Kept = { answer: count(deps, market, settings), countedAt: null };
    this.#kept.set(key, kept);
    kept.answer.then(
      (view) => (kept.countedAt = view.countedAt),
      // A failure is not kept: "Try again" counts again.
      () => this.#kept.get(key) === kept && this.#kept.delete(key),
    );
    return kept.answer;
  }
}

export async function viewOwedToSellers(
  deps: OwedToSellersDependencies,
  counts: OwedToSellersCounts,
  context: CallContext,
): Promise<Result<OwedToSellersView, OwedToSellersFailure>> {
  const { market } = context;
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'commission-payouts.unavailable' });
  const started = performance.now();
  try {
    return ok(await counts.read(deps, market, settings));
  } catch (error) {
    // The class only, never the message: it may hold the statement's values.
    logger.warn({
      msg: 'commission-payouts.owed-to-sellers-failed',
      thrown: error instanceof Error ? error.constructor.name : typeof error,
      durationMs: Math.round(performance.now() - started),
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'commission-payouts.unavailable' });
  }
}
