import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EmailKind } from '../../domain/marketing-consent';
import type { LegalDependencies } from '../legal-dependencies';
import { marketingEmailAudience, type MarketingEmailAudiencePage } from '../marketing-consent-flow';

interface Input {
  readonly kind: EmailKind;
  readonly after: Id<'Account'> | null;
  readonly limit: number;
}

/**
 * `legal.read-marketing-email-audience`: the customer accounts that agree now to marketing email of
 * one kind, a page at a time (rule `system`; the campaign emails of marketing are sent by a job).
 * Not exposed over HTTP.
 */
export class ReadMarketingEmailAudience extends UseCase<Input, MarketingEmailAudiencePage, never> {
  static override readonly access: AccessDeclaration = {
    name: 'legal.read-marketing-email-audience',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LegalDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return marketingEmailAudience(this.deps, context, input);
  }
}
