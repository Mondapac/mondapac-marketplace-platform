import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_OWN_REGISTRATION_MANAGE } from '../../contracts/permissions';
import {
  withdrawOwnRegistration,
  type OwnRegistrationChanged,
  type OwnRegistrationFailure,
  type OwnRegistrationDecisionInput,
} from '../own-registration-flow';
import type { TaxDependencies } from '../tax-dependencies';

/** `tax.withdraw-own-registration`: an admin withdraws the last recorded period, with the same. */
export class WithdrawOwnRegistration extends UseCase<
  OwnRegistrationDecisionInput,
  OwnRegistrationChanged,
  OwnRegistrationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.withdraw-own-registration',
    rule: { kind: 'permissions', allOf: [TAX_OWN_REGISTRATION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: OwnRegistrationDecisionInput) {
    return withdrawOwnRegistration(this.deps, context, input);
  }
}
