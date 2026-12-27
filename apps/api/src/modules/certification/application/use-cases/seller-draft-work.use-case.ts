import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SellerCertificateDraftWork } from '../../contracts/certification-seller-drafts.facade';
import type { SellerDraftCertificates } from '../ports/seller-draft-certificates';

export const MAX_DRAFT_WORK_SELLERS = 200;

export interface SellerDraftWorkDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly draftCertificates: SellerDraftCertificates;
}

type SellerDraftWorkMap = ReadonlyMap<Id<'Seller'>, SellerCertificateDraftWork>;
type SellerDraftWorkFailure = { readonly code: 'batch.too-large' };

/**
 * `sellerDraftWork` (seller sign-up; sellers design 8.4): when each seller last worked on a certificate
 * or a request for a missing issuer, and whether a certificate of it was ever approved. Rule `system`:
 * for the purge of abandoned applications in `sellers`, which keeps whoever worked lately.
 */
export class SellerDraftWorkQuery extends UseCase<
  { readonly sellerIds: readonly Id<'Seller'>[] },
  SellerDraftWorkMap,
  SellerDraftWorkFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'certification.seller-draft-work',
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
      async () => ok(await this.deps.draftCertificates.workOf(market, sellerIds)),
      { readOnly: true },
    );
  }
}
