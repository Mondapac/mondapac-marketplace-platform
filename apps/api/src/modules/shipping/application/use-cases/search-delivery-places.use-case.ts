import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  suggestPlaces,
  type AddressSearchDependencies,
  type AddressSearchFailure,
  type SuggestInput,
} from '../address-search';
import type { FoundPlace } from '../ports/address-search';

/**
 * `shipping.search-delivery-places`: the street addresses and suburbs that match what a buyer types in
 * Deliver to. A guest searches too, so anyone may ask; the limits per client and per process are the
 * guard. What was typed is neither stored nor logged.
 */
export class SearchDeliveryPlaces extends UseCase<
  SuggestInput,
  readonly FoundPlace[],
  AddressSearchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.search-delivery-places',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AddressSearchDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: SuggestInput,
  ): Promise<Result<readonly FoundPlace[], AddressSearchFailure>> {
    return suggestPlaces(this.deps, context, input);
  }
}

/** The answers of the address search, for its controllers. */
export type { AddressSearchFailure, FoundPlace };
