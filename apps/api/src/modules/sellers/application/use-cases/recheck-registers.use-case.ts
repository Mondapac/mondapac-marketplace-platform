import { Logger } from '@nestjs/common';
import { Temporal, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  RECHECK_RETRY_HOURS,
  recheckBatchSize,
  recheckCoversAll,
} from '../../domain/register-recheck';
import { logAnswer, lookupPlanOf, reserveMarketBudget } from '../register/register-lookup';
import {
  askAboutTarget,
  openTarget,
  relookupTargetOf,
  type OpenedTarget,
  type RegisterRelookupDependencies,
} from '../register/register-relookup';
import type { TaxCheckReader } from '../ports/tax-check.reader';

/** A run starts no call after this long, so that it ends well inside the job's lock. */
export const RECHECK_MAX_WORK = Temporal.Duration.from({ seconds: 90 });
/** After this many calls in a row without an answer the register is taken to be down. */
export const RECHECK_MAX_UNANSWERED = 3;
/** Sellers read beside the calls that are left, for the ones that turn out not to be askable. */
export const RECHECK_SPARE = 10;

export interface RecheckRegistersDependencies extends RegisterRelookupDependencies {
  readonly taxChecks: TaxCheckReader;
}

export interface RecheckedRegisters {
  /** Sellers the register was asked about, and how many of them it answered. */
  readonly asked: number;
  readonly answered: number;
  readonly failed: number;
  /** Why the run ended before its batch did; null when it did not. */
  readonly stopped: 'no-register' | 'budget' | 'register-down' | 'time' | null;
}

/**
 * `sellers.recheck-registers` (sellers design 7.7, slice 11; ADR-0073 decision 3.3; tax section PR 1.2),
 * system actor, one Market per run: asks the business register again about approved sellers whose last
 * answer is as old as the Market allows (`maxResultAge`, a month). A Market without a register, or without
 * its key, does nothing. The work is spread over the month and takes at most half of the Market's daily
 * budget (domain/register-recheck.ts).
 *
 * It changes no state of a seller. A register that did not answer says nothing: an earlier answer stays,
 * nobody is marked, and the seller is asked about again a day later. A difference opens the check an
 * admin sees and the notice to the seller, exactly as an admin's own check does.
 */
export class RecheckRegisters extends UseCase<void, RecheckedRegisters, never> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.recheck-registers',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('RecheckRegisters');

  constructor(
    gate: UseCaseGate,
    private readonly deps: RecheckRegistersDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<RecheckedRegisters, never>> {
    const { deps } = this;
    const { market } = context;
    const counts = { asked: 0, answered: 0, failed: 0 };
    const plan = lookupPlanOf(deps, market);
    if (plan === null) return ok({ ...counts, stopped: 'no-register' });
    const { settings } = plan;
    const startedAt = deps.clock.now();
    const load = await this.read(market, () => deps.taxChecks.recheckLoad(market, startedAt));
    const batch = recheckBatchSize(load, settings);
    if (!recheckCoversAll(load.approved, settings)) {
      this.#logger.warn({
        msg: 'sellers.recheck-registers.budget-too-small',
        approved: load.approved,
        marketDailyBudget: settings.marketDailyBudget,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    const lastStart = startedAt.add(RECHECK_MAX_WORK);
    let reserved = 0;
    let unanswered = 0;
    // Every seller this run is done with: one that cannot be asked never stands in the way of the next.
    const done: Id<'Seller'>[] = [];
    while (reserved < batch) {
      const due = await this.read(market, () =>
        deps.taxChecks.dueForRecheck(market, {
          answeredBefore: startedAt.subtract({ hours: 24 * settings.maxResultAgeDays }),
          triedBefore: startedAt.subtract({ hours: RECHECK_RETRY_HOURS }),
          except: done,
          limit: batch - reserved + RECHECK_SPARE,
        }),
      );
      if (due.length === 0) break;
      for (const sellerId of due) {
        if (reserved >= batch) break;
        if (Temporal.Instant.compare(deps.clock.now(), lastStart) > 0) {
          return ok({ ...counts, stopped: 'time' });
        }
        done.push(sellerId);
        const target = await relookupTargetOf(deps, context, sellerId, 'approved');
        if (!target.ok) {
          // A decision that began since the list was read is no fault: the next run takes the seller.
          if (target.error.code !== 'file.decision-in-progress') {
            this.failed(context, sellerId, target.error.code);
            counts.failed += 1;
          }
          continue;
        }
        const opened = await openTarget(deps, context, target.value, {
          kind: 'job',
          accountId: null,
        });
        if (!opened.ok) {
          this.failed(context, sellerId, opened.error.code);
          counts.failed += 1;
          continue;
        }
        const budget = await reserveMarketBudget(deps, context, settings);
        if (!budget.ok || !budget.value.allowed) return ok({ ...counts, stopped: 'budget' });
        // The call counts from here on, whatever becomes of its answer.
        reserved += 1;
        const checked = await askAboutTarget(deps, context, opened.value);
        if (!checked.ok) {
          // `conflict.stale`: the seller or an admin was at work on it, and what they wrote stands.
          if (checked.error.code !== 'conflict.stale') {
            this.failed(context, sellerId, checked.error.code);
            counts.failed += 1;
            await this.logTry(context, opened.value.run);
          }
          continue;
        }
        counts.asked += 1;
        if (checked.value.answer !== 'unavailable') {
          counts.answered += 1;
          unanswered = 0;
          continue;
        }
        unanswered += 1;
        if (unanswered >= RECHECK_MAX_UNANSWERED) {
          return ok({ ...counts, stopped: 'register-down' });
        }
      }
    }
    return ok({ ...counts, stopped: null });
  }

  private async read<T>(market: MarketContext, work: () => Promise<T>): Promise<T> {
    const read = await this.deps.unitOfWork.run(market, async () => ok(await work()), {
      readOnly: true,
    });
    if (!read.ok) throw new Error('recheck-registers: the read unit failed');
    return read.value;
  }

  /**
   * The call was made and nothing of it was kept: the log says so, as a call without an answer. Without
   * it the seller would be the first in line again an hour later, for ever.
   */
  private async logTry(context: CallContext, run: OpenedTarget['run']): Promise<void> {
    const { unitOfWork, clock } = this.deps;
    const nothing = {
      outcome: 'unavailable',
      tax: { registered: null, registeredFrom: null },
    } as const;
    try {
      await unitOfWork.run(context.market, async () =>
        ok(await logAnswer(this.deps, context.market, run, nothing, clock.now())),
      );
    } catch {
      this.failed(context, run.sellerId, 'try-not-logged');
    }
  }

  private failed(context: CallContext, sellerId: Id<'Seller'>, code: string): void {
    this.#logger.error({
      msg: 'sellers.recheck-registers.seller-failed',
      code,
      sellerId,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
