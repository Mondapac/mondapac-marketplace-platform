import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { InvoiceIdentity } from '../../contracts/sellers.facade';
import type { BusinessIdentifierSchemes } from '../ports/business-identifier-scheme';
import {
  readApprovedFor,
  type CarrierPickupDependencies,
  type CarrierPickupFailure,
  type CarrierPickupInput,
} from './carrier-pickup.use-case';

export interface InvoiceIdentityDependencies extends CarrierPickupDependencies {
  readonly identifierSchemes: BusinessIdentifierSchemes;
}

/**
 * `invoiceIdentity` (tax 3.1): the legal name, the store name and the business identifier of a
 * seller's **approved** revision, in clear, for ordering to seal into the invoice of one paid seller
 * order. Rule `system`. The same audited read as `carrierPickup`; no address, phone or email leaves.
 */
export class InvoiceIdentityRead extends UseCase<
  CarrierPickupInput,
  InvoiceIdentity,
  CarrierPickupFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.invoice-identity',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: InvoiceIdentityDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CarrierPickupInput,
  ): Promise<Result<InvoiceIdentity, CarrierPickupFailure>> {
    const rules = this.deps.identifierSchemes.schemeOf(context.market);
    return readApprovedFor(this.deps, context, input, 'invoice', (sellerId, content) => ({
      sellerId,
      legalName: content.businessName,
      storeName: content.storeName,
      // A number of another scheme than the Market's is no number to print.
      identifier:
        content.identifier === null || content.identifier.scheme !== rules?.scheme
          ? null
          : { scheme: rules.scheme, number: rules.display(content.identifier.value) },
    }));
  }
}
