import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  accountOf,
  type AddressSearchDependencies,
  type AddressSearchFailure,
} from '../address-search';

/** `shipping.view-seller-address-search`: whether the setup's address step offers a search. */
export class ViewSellerAddressSearch extends UseCase<
  Record<string, never>,
  { readonly on: boolean },
  AddressSearchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.view-seller-address-search',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AddressSearchDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<{ readonly on: boolean }, AddressSearchFailure>> {
    const account = accountOf(context, 'seller');
    return Promise.resolve(
      account.ok ? ok({ on: this.deps.search.countryOf(context.market) !== null }) : account,
    );
  }
}
