import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SellerProductDraftWork } from '../../contracts/catalog-seller-drafts.facade';
import type { OfferSellUnitsFailure } from '../offers/offer-sell-units-request';
import type { SellerDraftsReader } from '../ports/seller-drafts.reader';
import { requestedSellers, type SellersWithProductsInput } from './sellers-with-products.use-case';

export interface SellerDraftWorkDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sellerDrafts: SellerDraftsReader;
}

type SellerDraftWorkMap = ReadonlyMap<Id<'Seller'>, SellerProductDraftWork>;

/**
 * `sellerDraftWork` (seller sign-up PR 0.6b): when each of at most 200 sellers last worked on a
 * product, and whether anything of it is more than a draft. Rule `system`: for the purge of abandoned
 * applications in `sellers`, which keeps whoever worked lately.
 */
export class SellerDraftWorkQuery extends UseCase<
  SellersWithProductsInput,
  SellerDraftWorkMap,
  OfferSellUnitsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.seller-draft-work',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerDraftWorkDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    { market }: CallContext,
    input: SellersWithProductsInput,
  ): Promise<Result<SellerDraftWorkMap, OfferSellUnitsFailure>> {
    const requested = requestedSellers(input.sellerIds);
    if (!requested.ok) return requested;
    return this.deps.unitOfWork.run<SellerDraftWorkMap, OfferSellUnitsFailure>(
      market,
      async () => ok(await this.deps.sellerDrafts.workOf(market, requested.value)),
      { readOnly: true },
    );
  }
}
