import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EmailKind } from '../../domain/marketing-consent';
import type { LegalDependencies } from '../legal-dependencies';
import {
  newMarketingEmailAgreements,
  type MarketingEmailAudiencePage,
} from '../marketing-consent-flow';

interface Input {
  readonly kind: EmailKind;
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
  readonly after: Id<'Account'> | null;
  readonly limit: number;
}

/**
 * `legal.read-new-marketing-email-agreements`: the customer accounts that agreed to marketing email
 * for the first time in a time window, a page at a time (rule `system`; the automatic welcome email
 * is sent by a job). Not exposed over HTTP.
 */
export class ReadNewMarketingEmailAgreements extends UseCase<
  Input,
  MarketingEmailAudiencePage,
  { readonly code: 'validation.failed' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'legal.read-new-marketing-email-agreements',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LegalDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return newMarketingEmailAgreements(this.deps, context, input);
  }
}
