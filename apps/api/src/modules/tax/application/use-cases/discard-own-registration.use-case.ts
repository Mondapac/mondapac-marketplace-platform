import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_OWN_REGISTRATION_MANAGE } from '../../contracts/permissions';
import {
  discardOwnRegistration,
  type OwnRegistrationChanged,
  type OwnRegistrationFailure,
  type OwnRegistrationInput,
} from '../own-registration-flow';
import type { TaxDependencies } from '../tax-dependencies';

/** `tax.discard-own-registration`: an admin discards a prepared period. */
export class DiscardOwnRegistration extends UseCase<
  OwnRegistrationInput,
  OwnRegistrationChanged,
  OwnRegistrationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.discard-own-registration',
    rule: { kind: 'permissions', allOf: [TAX_OWN_REGISTRATION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: OwnRegistrationInput) {
    return discardOwnRegistration(this.deps, context, input);
  }
}
