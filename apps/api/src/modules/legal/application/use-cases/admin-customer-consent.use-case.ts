import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  AdminCustomerConsent as Consent,
  CustomerConsentFailure,
} from '../../contracts/customer-consent.facade';
import { LEGAL_CUSTOMER_CONSENT_VIEW } from '../../contracts/permissions';
import { readAdminCustomerConsent, type AdminConsentDependencies } from '../admin-customer-consent';

/**
 * `legal.admin-customer-consent`: one customer's current marketing consent per channel and the
 * version of the Terms of use they accepted, for the
 * customer page (customers management phase 2b). Rule `permissions
 * [legal.customer-consent.view]`, a platform admin not acting as anyone. Facade only.
 */
export class AdminCustomerConsent extends UseCase<
  { readonly accountId: Id<'Account'> },
  Consent,
  CustomerConsentFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'legal.admin-customer-consent',
    rule: { kind: 'permissions', allOf: [LEGAL_CUSTOMER_CONSENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminConsentDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly accountId: Id<'Account'> },
  ): Promise<Result<Consent, CustomerConsentFailure>> {
    return readAdminCustomerConsent(this.deps, context, input.accountId);
  }
}
