import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SellerPriceDraftWork } from '../../contracts/pricing-seller-drafts.facade';
import type { SellerDraftPrices } from '../ports/seller-draft-prices';

export const MAX_DRAFT_WORK_SELLERS = 200;

export interface SellerDraftWorkDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly draftPrices: SellerDraftPrices;
}

type SellerDraftWorkMap = ReadonlyMap<Id<'Seller'>, SellerPriceDraftWork>;
type SellerDraftWorkFailure = { readonly code: 'access.denied' | 'batch.too-large' };

/**
 * `sellerDraftWork` (seller sign-up PR 0.6b): when each seller last set a price, and whether it has
 * one that only an approved seller can set. Rule `system`: for the purge of abandoned applications in
 * `sellers`. Times and a flag only; no amount, no cost.
 */
export class SellerDraftWorkQuery extends UseCase<
  { readonly sellerIds: readonly Id<'Seller'>[] },
  SellerDraftWorkMap,
  SellerDraftWorkFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'pricing.seller-draft-work',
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
    { sellerIds }: { readonly sellerIds: readonly Id<'Seller'>[] },
  ): Promise<Result<SellerDraftWorkMap, SellerDraftWorkFailure>> {
    if (sellerIds.length > MAX_DRAFT_WORK_SELLERS) return err({ code: 'batch.too-large' });
    return this.deps.unitOfWork.run<SellerDraftWorkMap, SellerDraftWorkFailure>(
      market,
      async () => ok(await this.deps.draftPrices.workOf(market, sellerIds)),
      { readOnly: true },
    );
  }
}
