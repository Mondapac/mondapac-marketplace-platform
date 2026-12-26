import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OfferSellUnitsFailure } from '../offers/offer-sell-units-request';
import {
  requestedSellers,
  type SellersWithProductsDependencies,
  type SellersWithProductsInput,
} from './sellers-with-products.use-case';

/**
 * `sellersFirstOnSale` (seller sign-up 4.2): when each of at most 200 sellers first had a product on
 * sale, also when that Offer was taken off or deleted since. Rule `system`: for reporting's sign-up
 * funnel. Ids and times only.
 */
export class SellersFirstOnSaleQuery extends UseCase<
  SellersWithProductsInput,
  ReadonlyMap<Id<'Seller'>, Temporal.Instant>,
  OfferSellUnitsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.sellers-first-on-sale',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellersWithProductsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    { market }: CallContext,
    input: SellersWithProductsInput,
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, Temporal.Instant>, OfferSellUnitsFailure>> {
    const requested = requestedSellers(input.sellerIds);
    if (!requested.ok) return requested;
    if (requested.value.length === 0) return ok(new Map());
    return this.deps.unitOfWork.run<
      ReadonlyMap<Id<'Seller'>, Temporal.Instant>,
      OfferSellUnitsFailure
    >(
      market,
      async () =>
        ok(await this.deps.sellersWithProductsReader.firstOnSale(market, requested.value)),
      { readOnly: true },
    );
  }
}
