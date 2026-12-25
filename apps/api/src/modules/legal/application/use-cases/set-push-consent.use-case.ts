import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LegalDependencies } from '../legal-dependencies';
import {
  setPushConsent,
  type EmailPreferencesFailure,
  type PushConsentInput,
} from '../marketing-consent-flow';

/**
 * `legal.set-push-consent`: the customer agrees to marketing notifications on their devices, or
 * takes that back (rule `own-resources`). Called by notifications; not exposed over HTTP.
 */
export class SetPushConsent extends UseCase<
  PushConsentInput,
  { readonly granted: boolean },
  EmailPreferencesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'legal.set-push-consent',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LegalDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: PushConsentInput) {
    return setPushConsent(this.deps, context, input);
  }
}
