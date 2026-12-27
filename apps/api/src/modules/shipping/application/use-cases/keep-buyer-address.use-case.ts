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
 * `shipping.keep-buyer-address`: the address a signed-in buyer picked, asked once more in the form the
 * service's terms let us store. It is the dearer request, so it has a tighter limit of its own.
 */
export class KeepBuyerAddress extends UseCase<
  { readonly q: unknown },
  FoundPlace | null,
  AddressSearchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.keep-buyer-address',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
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
    const account = accountOf(context, 'customer');
    if (!account.ok) return account;
    const query = queryOf(q);
    if (!query.ok) return query;
    const found = await counted(this.deps, context, 'buyer-keep', account.value, () =>
      this.deps.search.storable(context.market, query.value),
    );
    return found.ok ? ok(found.value[0] ?? null) : found;
  }
}
