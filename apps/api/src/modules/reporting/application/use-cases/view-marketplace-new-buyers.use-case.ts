import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../../promotions';
import {
  BOUGHT_AGAIN_DAYS,
  boughtAgainGroup,
  boughtAgainOf,
  firstOrderEffectOf,
  newBuyersOf,
  type NewBuyers,
} from '../../domain/new-buyers';
import { windowOf, type ResolvedPeriod } from '../../domain/period';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import type { MarketingSourceFailure } from '../ports/marketing-sources';
import { marketingSection, readRows, type MarketingDependencies } from '../marketing-flow';

export interface NewBuyersAnswer {
  readonly period: ResolvedPeriod;
  readonly generatedAt: Temporal.Instant;
  readonly currency: string;
  readonly buyers: NewBuyers;
}

/**
 * How long "bought again" may take. Less than the dashboard waits for the whole section (1.5 s), so
 * a slow count of a large group leaves the other figures standing.
 */
export const BOUGHT_AGAIN_TIMEOUT_MS = 1_000;

/** The answer, or `access.unavailable` once the time is over; a late answer or failure is dropped. */
async function inTime<T>(
  answer: Promise<Result<T, MarketingSourceFailure>>,
  ms: number,
): Promise<Result<T, MarketingSourceFailure>> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<Result<T, MarketingSourceFailure>>((resolve) => {
    timer = setTimeout(() => resolve(err({ code: 'access.unavailable' })), ms);
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `reporting.view-marketplace-new-buyers` (marketing plan PR 0.8): the buyers whose first order was
 * paid in the period, first against repeat seller orders, how many of an earlier group bought again
 * within 30 days (ordering's two totals), and what the Market's first-order discount did. Counts
 * only: reporting holds no customer. Keys `commission-payouts.settlement.view` and
 * `promotions.promotion.manage`, a platform admin acting as themselves. When ordering cannot answer,
 * or not in time, only "bought again" is missing.
 */
export class ViewMarketplaceNewBuyers extends UseCase<KpiInput, NewBuyersAnswer, KpiFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-new-buyers',
    rule: {
      kind: 'permissions',
      allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key, PROMOTIONS_PROMOTION_MANAGE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
    private readonly boughtAgainTimeoutMs = BOUGHT_AGAIN_TIMEOUT_MS,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<NewBuyersAnswer, KpiFailure>> {
    const { market } = context;
    return marketingSection('new-buyers', this.deps, context, input, async (scope) => {
      const { period, currency } = scope;
      const group = boughtAgainGroup(period, scope.today);
      const [rows, running, again] = await Promise.all([
        readRows(this.deps, context, (reader) =>
          Promise.all([
            reader.buyerCounts(market, currency, period.current),
            reader.buyerCounts(market, currency, period.previous),
            reader.discountTotals(market, currency, period.current),
            reader.historyRead(market),
          ]),
        ),
        this.deps.sources.running(context, [], 1),
        inTime(
          this.deps.sources.repeatBuyers(context, windowOf(group, scope.zone), BOUGHT_AGAIN_DAYS),
          this.boughtAgainTimeoutMs,
        ),
      ]);
      if (!running.ok) return running;
      if (!again.ok && again.error.code !== 'access.unavailable') return again;
      const [current, previous, totals, historyRead] = rows;
      const firstOrder = totals.byKind.find((row) => row.kind === 'first-order');
      return ok({
        period,
        generatedAt: scope.generatedAt,
        currency,
        buyers: newBuyersOf(
          current,
          previous,
          boughtAgainOf(group, again.ok ? again.value : null),
          firstOrderEffectOf({
            on: running.value.firstOrderOn,
            historyRead,
            orders: firstOrder?.uses ?? 0,
            cost: firstOrder?.amount ?? 0n,
            newBuyers: current.newBuyers,
          }),
        ),
      });
    });
  }
}
