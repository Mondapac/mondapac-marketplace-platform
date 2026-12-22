import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { MAX_POPULARITY_SELLERS, type RankingFailure } from '../../contracts';
import type { SellerPopularityTier } from '../../domain/seller-popularity';
import type { OfferSalesRankStore } from '../ports/offer-sales-ranks.store';

export interface SellerPopularityInput {
  readonly sellerIds: readonly Id<'Seller'>[];
}

export interface SellerPopularityDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly ranks: OfferSalesRankStore;
}

/**
 * `ordering.seller-popularity` (storefront sellers page, phase 3): the stored popularity tier of
 * each asked seller; one without a tier is absent. Rule `anonymous`: the buyer site's store list is
 * public. A coarse tier only, never a count, a buyer or an amount, and in-process only: the caller
 * orders stores by it and never shows it. Reads only the table the 15-minute job rebuilds. One
 * read-only unit.
 */
export class SellerPopularityQuery extends UseCase<
  SellerPopularityInput,
  ReadonlyMap<Id<'Seller'>, SellerPopularityTier>,
  RankingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.seller-popularity',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerPopularityDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SellerPopularityInput,
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, SellerPopularityTier>, RankingFailure>> {
    const sellerIds = input?.sellerIds;
    if (
      !Array.isArray(sellerIds) ||
      sellerIds.length > MAX_POPULARITY_SELLERS ||
      !sellerIds.every((id) => typeof id === 'string' && parseId<'Seller'>(id).ok)
    ) {
      return err({ code: 'validation.failed', fields: [{ path: 'sellerIds', code: 'invalid' }] });
    }
    if (sellerIds.length === 0) return ok(new Map());
    return this.deps.unitOfWork.run<
      ReadonlyMap<Id<'Seller'>, SellerPopularityTier>,
      RankingFailure
    >(
      context.market,
      async () => ok(await this.deps.ranks.sellerTiers(context.market, sellerIds)),
      { readOnly: true },
    );
  }
}
