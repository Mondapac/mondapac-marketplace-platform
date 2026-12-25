import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LegalDependencies } from '../legal-dependencies';
import { viewPushConsent } from '../marketing-consent-flow';

/**
 * `legal.view-push-consent`: whether the customer agreed to marketing notifications on their
 * devices (rule `own-resources`). Called by notifications; not exposed over HTTP.
 */
export class ViewPushConsent extends UseCase<
  Record<string, never>,
  { readonly granted: boolean },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'legal.view-push-consent',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LegalDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewPushConsent(this.deps, context);
  }
}
