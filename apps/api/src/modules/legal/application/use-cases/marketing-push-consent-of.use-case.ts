import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EmailKind } from '../../domain/marketing-consent';
import type { LegalDependencies } from '../legal-dependencies';
import { marketingConsentOf } from '../marketing-consent-flow';

/**
 * `legal.marketing-push-consent-of`: whether a marketing notification of one kind may go to
 * the devices of a customer account
 * (rule `system`; the campaign notifications are sent by a job). Not exposed over HTTP.
 */
export class MarketingPushConsentOf extends UseCase<
  { readonly accountId: Id<'Account'>; readonly kind: EmailKind },
  { readonly granted: boolean },
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'legal.marketing-push-consent-of',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LegalDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly accountId: Id<'Account'>; readonly kind: EmailKind },
  ) {
    return marketingConsentOf(this.deps, context, 'push', input);
  }
}
