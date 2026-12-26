import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { AdminCreditsByIdQuery } from '../application/use-cases/admin-credits-by-id.use-case';
import type { AdminCreditsGivenQuery } from '../application/use-cases/admin-credits-given.use-case';
import type { PointsCreditsByIdQuery } from '../application/use-cases/points-credits-by-id.use-case';
import type { PointsCreditsGivenQuery } from '../application/use-cases/points-credits-given.use-case';
import type { PointsCreditCostQuery } from '../application/use-cases/points-credit-cost.use-case';
import type { AdminCreditReportWindow, WalletReportingFacade } from '../contracts';

/** Passes the caller's `CallContext` unchanged to one use case, so the gate runs. */
export class WalletReportingFacadeImplementation implements WalletReportingFacade {
  constructor(
    private readonly byId: AdminCreditsByIdQuery,
    private readonly given: AdminCreditsGivenQuery,
    private readonly points: PointsCreditCostQuery,
    private readonly pointsById: PointsCreditsByIdQuery,
    private readonly pointsGiven: PointsCreditsGivenQuery,
  ) {}

  adminCredits(
    context: CallContext,
    request: { readonly creditIds: readonly Id<'WalletCreditRequest'>[] },
  ) {
    return this.byId.execute(context, request);
  }

  adminCreditsGiven(
    context: CallContext,
    request: {
      readonly window: AdminCreditReportWindow;
      readonly after: string | null;
      readonly limit: number;
    },
  ) {
    return this.given.execute(context, request);
  }

  pointsCredits(
    context: CallContext,
    request: { readonly creditIds: readonly Id<'WalletJournal'>[] },
  ) {
    return this.pointsById.execute(context, request);
  }

  pointsCreditsGiven(
    context: CallContext,
    request: Parameters<WalletReportingFacade['pointsCreditsGiven']>[1],
  ) {
    return this.pointsGiven.execute(context, request);
  }

  pointsCreditCost(
    context: CallContext,
    request: Parameters<WalletReportingFacade['pointsCreditCost']>[1],
  ) {
    return this.points.execute(context, request);
  }
}
