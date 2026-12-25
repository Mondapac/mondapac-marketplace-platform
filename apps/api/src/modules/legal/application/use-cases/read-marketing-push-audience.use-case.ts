import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EmailKind } from '../../domain/marketing-consent';
import type { LegalDependencies } from '../legal-dependencies';
import { marketingAudience, type MarketingAudiencePage } from '../marketing-consent-flow';

interface Input {
  readonly kind: EmailKind;
  readonly after: Id<'Account'> | null;
  readonly limit: number;
}

/**
 * `legal.read-marketing-push-audience`: the customer accounts that agree now to marketing
 * notifications of one kind, a page at a time (rule `system`; the campaign notifications of marketing are sent by a job).
 * Not exposed over HTTP.
 */
export class ReadMarketingPushAudience extends UseCase<Input, MarketingAudiencePage, never> {
  static override readonly access: AccessDeclaration = {
    name: 'legal.read-marketing-push-audience',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LegalDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return marketingAudience(this.deps, context, 'push', input);
  }
}
