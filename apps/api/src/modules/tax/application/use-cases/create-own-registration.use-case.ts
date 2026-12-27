import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_OWN_REGISTRATION_MANAGE } from '../../contracts/permissions';
import {
  createOwnRegistration,
  type OwnRegistrationChanged,
  type OwnRegistrationFailure,
} from '../own-registration-flow';
import type { TaxDependencies } from '../tax-dependencies';

/** `tax.create-own-registration`: an admin prepares a period of Mondapac's own registration. */
export class CreateOwnRegistration extends UseCase<
  { readonly body: unknown },
  OwnRegistrationChanged,
  OwnRegistrationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.create-own-registration',
    rule: { kind: 'permissions', allOf: [TAX_OWN_REGISTRATION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly body: unknown }) {
    return createOwnRegistration(this.deps, context, input);
  }
}
