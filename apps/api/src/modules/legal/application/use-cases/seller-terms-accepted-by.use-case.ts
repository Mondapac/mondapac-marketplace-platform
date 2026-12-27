import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { TermsUnavailable } from '../../contracts/seller-acceptance.facade';
import {
  sellerTermsAcceptedBy,
  type SellerAcceptanceDependencies,
} from '../seller-acceptance-flow';

/**
 * `legal.seller-terms-accepted-by`: which sellers accepted the version that is published now, for the
 * job in `sellers` that asks the others. Rule `system`.
 */
export class SellerTermsAcceptedBy extends UseCase<
  { readonly sellerIds: readonly Id<'Seller'>[] },
  { readonly versionNo: number; readonly accepted: ReadonlySet<Id<'Seller'>> } | null,
  { readonly code: 'access.denied' } | TermsUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'legal.seller-terms-accepted-by',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerAcceptanceDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    { sellerIds }: { readonly sellerIds: readonly Id<'Seller'>[] },
  ) {
    return sellerTermsAcceptedBy(this.deps, context, sellerIds);
  }
}
