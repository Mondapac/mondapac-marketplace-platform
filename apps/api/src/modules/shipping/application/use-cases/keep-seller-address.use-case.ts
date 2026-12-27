import { ok } from '@mondapac/shared-kernel';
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
 * `shipping.keep-seller-address`: the address a signed-in seller picked, asked once more in the form the
 * service's terms let us store. It is the dearer request, so it has a tighter limit of its own.
 */
export class KeepSellerAddress extends UseCase<
  { readonly q: unknown },
  FoundPlace | null,
  AddressSearchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.keep-seller-address',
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
  ): Promise<Result<FoundPlace | null, AddressSearchFailure>> {
    const account = accountOf(context, 'seller');
    if (!account.ok) return account;
    const query = queryOf(q);
    if (!query.ok) return query;
    const found = await counted(this.deps, context, 'seller-keep', account.value, () =>
      this.deps.search.storable(context.market, query.value),
    );
    return found.ok ? ok(found.value[0] ?? null) : found;
  }
}
