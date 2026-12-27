import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { LOYALTY_PROGRAM_VIEW, type LoyaltyReportFacade } from '../../../loyalty';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../../promotions';
import { windowOf, type ResolvedPeriod } from '../../domain/period';
import { pointsProgramOf, type PointsProgram } from '../../domain/points-program';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import { marketingSection, type MarketingDependencies } from '../marketing-flow';

export interface PointsProgramDependencies extends Pick<MarketingDependencies, 'zone' | 'clock'> {
  /** Read as the caller: loyalty checks its own key. */
  readonly loyalty: LoyaltyReportFacade;
}

export interface PointsProgramAnswer {
  readonly period: ResolvedPeriod;
  readonly generatedAt: Temporal.Instant;
  readonly currency: string;
  readonly points: PointsProgram;
}

/**
 * `reporting.view-marketplace-points-program` (marketing plan PR 6.9): the points given and used in the
 * period, and what is owed, waits and ends soon now, as loyalty adds them up from its ledger. Keys
 * `commission-payouts.settlement.view`, `promotions.promotion.manage` and `loyalty.program.view`, a
 * platform admin acting as themselves.
 */
export class ViewMarketplacePointsProgram extends UseCase<
  KpiInput,
  PointsProgramAnswer,
  KpiFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-points-program',
    rule: {
      kind: 'permissions',
      allOf: [
        COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
        PROMOTIONS_PROMOTION_MANAGE.key,
        LOYALTY_PROGRAM_VIEW.key,
      ],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PointsProgramDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<PointsProgramAnswer, KpiFailure>> {
    return marketingSection('points-program', this.deps, context, input, async (scope) => {
      const { period, currency, zone, generatedAt } = scope;
      const window = windowOf(period.current, zone);
      const figures = await this.deps.loyalty.pointsFigures(context, window);
      if (!figures.ok) return err(figures.error);
      // Two currencies cannot be told as one amount.
      if (figures.value !== null && figures.value.currency !== currency) {
        return err({ code: 'access.unavailable' });
      }
      return ok({ period, generatedAt, currency, points: pointsProgramOf(figures.value) });
    });
  }
}
