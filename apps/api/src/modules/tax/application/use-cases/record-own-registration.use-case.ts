import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_OWN_REGISTRATION_MANAGE } from '../../contracts/permissions';
import {
  recordOwnRegistration,
  type OwnRegistrationChanged,
  type OwnRegistrationFailure,
  type OwnRegistrationDecisionInput,
} from '../own-registration-flow';
import type { TaxDependencies } from '../tax-dependencies';

/** `tax.record-own-registration`: an admin records a period: protected key, reason and two-step code. */
export class RecordOwnRegistration extends UseCase<
  OwnRegistrationDecisionInput,
  OwnRegistrationChanged,
  OwnRegistrationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.record-own-registration',
    rule: { kind: 'permissions', allOf: [TAX_OWN_REGISTRATION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: OwnRegistrationDecisionInput) {
    return recordOwnRegistration(this.deps, context, input);
  }
}
