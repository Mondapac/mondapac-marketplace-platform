import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  accountOf,
  counted,
  queryOf,
  type AddressSearchDependencies,
  type AddressSearchFailure,
} from '../address-search';
import type { FoundPlace } from '../ports/address-search';

/**
 * `shipping.search-seller-streets`: the street addresses that match what a seller types in the address
 * step of the setup, so also before the seller is approved.
 */
export class SearchSellerStreets extends UseCase<
  { readonly q: unknown },
  readonly FoundPlace[],
  AddressSearchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.search-seller-streets',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AddressSearchDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { q }: { readonly q: unknown },
  ): Promise<Result<readonly FoundPlace[], AddressSearchFailure>> {
    const account = accountOf(context, 'seller');
    if (!account.ok) return account;
    const query = queryOf(q);
    if (!query.ok) return query;
    return counted(this.deps, context, 'seller-search', account.value, () =>
      this.deps.search.streets(context.market, query.value),
    );
  }
}
