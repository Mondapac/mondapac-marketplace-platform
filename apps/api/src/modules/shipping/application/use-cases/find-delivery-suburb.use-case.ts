import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  placeAtPin,
  type AddressSearchDependencies,
  type AddressSearchFailure,
} from '../address-search';
import type { FoundPlace } from '../ports/address-search';

interface Input {
  readonly point: unknown;
  /** Whom the request is counted for. */
  readonly client: string;
}

/**
 * `shipping.find-delivery-suburb`: the suburb at a buyer's pin or device location. Anyone may ask, so
 * the street address the service found there is never part of the answer.
 */
export class FindDeliverySuburb extends UseCase<Input, FoundPlace | null, AddressSearchFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.find-delivery-suburb',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AddressSearchDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { point, client }: Input,
  ): Promise<Result<FoundPlace | null, AddressSearchFailure>> {
    const found = await placeAtPin(this.deps, context, point, client);
    return found.ok && found.value !== null ? ok({ ...found.value, street: '' }) : found;
  }
}
