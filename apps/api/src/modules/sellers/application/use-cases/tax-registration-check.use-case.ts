import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_TAX_REGISTRATION_MANAGE } from '../../contracts/permissions';
import {
  relookupRegister,
  type RegisterRelookup,
  type RegisterRelookupDependencies,
  type RegisterRelookupFailure,
  type RegisterRelookupInput,
} from '../register/register-relookup';
import { adminOnSeller, logOutcome } from '../tax-registration/tax-change-flow';

/**
 * `sellers.tax-registration-check`: "Check now" on the GST card of an approved seller (ADR-0073
 * decision 3.1). Rule `permissions [sellers.tax-registration.manage]`, an admin session, never
 * acting as a seller; no two-step code, because the register answers, not the admin. The steps,
 * limits and audit row are those of a reviewer's re-lookup ({@link relookupRegister}). A match
 * settles the answer in force, the first difference stores the deadline.
 */
export class TaxRegistrationCheck extends UseCase<
  RegisterRelookupInput,
  RegisterRelookup,
  RegisterRelookupFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.tax-registration-check',
    rule: { kind: 'permissions', allOf: [SELLERS_TAX_REGISTRATION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RegisterRelookupDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: RegisterRelookupInput,
  ): Promise<Result<RegisterRelookup, RegisterRelookupFailure>> {
    const who = adminOnSeller(context, input?.sellerId);
    const result = who.ok
      ? await relookupRegister(this.deps, context, { sellerId: who.value.sellerId }, 'approved')
      : err(who.error);
    logOutcome(context, 'sellers.tax-registration-check', result);
    return result;
  }
}
