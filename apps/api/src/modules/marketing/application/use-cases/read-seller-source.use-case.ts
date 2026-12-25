import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { sellerSourceOf, type SourceDependencies, type SourceFailure } from '../source-flow';

/**
 * `marketing.read-seller-source`: the shop that brought a shop, or null. Rule `system`. Not
 * exposed over HTTP.
 */
export class ReadSellerSource extends UseCase<
  { readonly sellerId: Id<'Seller'> },
  Id<'Seller'> | null,
  SourceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.read-seller-source',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SourceDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly sellerId: Id<'Seller'> },
  ): Promise<Result<Id<'Seller'> | null, SourceFailure>> {
    return sellerSourceOf(this.deps, context, input.sellerId);
  }
}
