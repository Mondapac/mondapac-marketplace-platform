import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_OWN_REGISTRATION_VIEW } from '../../contracts/permissions';
import {
  listOwnRegistrations,
  type OwnRegistrationsView,
  type OwnRegistrationFailure,
} from '../own-registration-flow';
import type { TaxDependencies } from '../tax-dependencies';

export type { OwnRegistrationsView, OwnRegistrationView } from '../own-registration-flow';

/** `tax.list-own-registrations`: an admin reads Mondapac's status and every period. */
export class ListOwnRegistrations extends UseCase<
  Record<string, never>,
  OwnRegistrationsView,
  OwnRegistrationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.list-own-registrations',
    rule: { kind: 'permissions', allOf: [TAX_OWN_REGISTRATION_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return listOwnRegistrations(this.deps, context);
  }
}
