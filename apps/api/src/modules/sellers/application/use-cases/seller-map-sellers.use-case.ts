import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_SELLER_VIEW } from '../../contracts/permissions';
import type { SellerMapSellersAnswer } from '../../domain/seller-map';
import type { SellersUnavailable } from '../draft/draft-support';
import type { AreaNameSource } from '../ports/service-area-names.repository';
import type { SellerAccessStateSource } from '../ports/seller-account-directory';
import type { SellerMapReader } from '../ports/seller-map.reader';
import type { OnboardingAreas } from '../ports/seller-market-formats';
import { parseActivityFilter, readMapSellers, sellerMapFailed } from '../seller-map';
import type { SellerIdsRefused } from '../summaries/read-seller-summaries';
import { listAreasOf } from './list.use-case';

export interface SellerMapSellersInput {
  /** Marks the sellers that carry this business activity; null: no filter. */
  readonly activityId: string | null;
}

export type SellerMapSellersFailure = AccessDenied | SellerIdsRefused | SellersUnavailable;

export interface SellerMapSellersDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accessStates: SellerAccessStateSource;
  readonly sellerMap: SellerMapReader;
  readonly onboardingAreas: OnboardingAreas;
  readonly areaNames: AreaNameSource;
}

/**
 * `sellerMapSellers` (seller map PR 2, ADR-0074 decision 6): every seller on the Market's map with
 * its standing and postcode, for the totals `dashboard` works out. Two keys: the rule
 * `permissions [sellers.seller.view]` here, and `identity.seller-access.view`, which `identity` checks
 * with the caller's context; without it the answer is `access.denied`. `identity` first, then one
 * read-only unit (ADR-0025). Never over HTTP: a postcode of one seller leaves the API only under the
 * keys of ADR-0074 decision 7.
 */
export class SellerMapSellers extends UseCase<
  SellerMapSellersInput,
  SellerMapSellersAnswer,
  SellerMapSellersFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.seller-map-sellers',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerMapSellersDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SellerMapSellersInput,
  ): Promise<Result<SellerMapSellersAnswer, SellerMapSellersFailure>> {
    const activityId = parseActivityFilter(input?.activityId);
    if (activityId === undefined) {
      return err({ code: 'validation.failed', fields: [{ path: 'activityId', code: 'format' }] });
    }
    const { unitOfWork, accessStates, sellerMap, areaNames } = this.deps;
    try {
      const access = await accessStates.statesNotRejected(context);
      const read = await unitOfWork.run(
        context.market,
        async () => ok(await readMapSellers(sellerMap, context, access, activityId)),
        { readOnly: true },
      );
      if (!read.ok) return err({ code: 'sellers.unavailable' });
      const areas = await listAreasOf(this.deps, context, await areaNames.edited(context.market));
      return ok({ sellers: read.value, areas });
    } catch (error) {
      return sellerMapFailed(context, SellerMapSellers.access.name, error);
    }
  }
}
