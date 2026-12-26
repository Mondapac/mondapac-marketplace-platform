import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLER_ACCESS_VIEW } from '../../../identity';
import { SELLERS_SELLER_VIEW } from '../../../sellers';
import { windowOf, type ResolvedPeriod } from '../../domain/period';
import { sellerSignUpFunnelOf, type SellerSignUpFunnel } from '../../domain/seller-sign-ups';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import { marketingSection, readRows } from '../marketing-flow';
import type { MarketZone } from '../ports/market-zone';
import type { SellerSignUpStore } from '../ports/seller-sign-up-store';

export interface ViewSellerSignUpsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reader: Pick<SellerSignUpStore, 'startedIn'>;
  readonly zone: MarketZone;
  readonly clock: Clock;
}

export interface SellerSignUpsAnswer {
  readonly period: ResolvedPeriod;
  readonly generatedAt: Temporal.Instant;
  readonly funnel: SellerSignUpFunnel;
}

/**
 * `reporting.view-marketplace-seller-sign-ups` (seller sign-up 4.2): the seller sign-ups started in
 * the period's Market days and how far each got until now, with median times. Counts only, never a
 * seller. No comparison with the period before: its sign-ups had longer to finish. Keys
 * `sellers.seller.view` and `identity.seller-access.view`, those of the Sellers list; a platform
 * admin acting as themselves. One read-only unit.
 */
export class ViewMarketplaceSellerSignUps extends UseCase<
  KpiInput,
  SellerSignUpsAnswer,
  KpiFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-seller-sign-ups',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_VIEW.key, SELLER_ACCESS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ViewSellerSignUpsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<SellerSignUpsAnswer, KpiFailure>> {
    return marketingSection(
      'seller-sign-ups',
      this.deps,
      context,
      input,
      async ({ period, zone, generatedAt }) => {
        const { started, proven } = await readRows(this.deps, context, (reader) =>
          reader.startedIn(context.market, windowOf(period.current, zone)),
        );
        return ok({ period, generatedAt, funnel: sellerSignUpFunnelOf(started, proven) });
      },
    );
  }
}
