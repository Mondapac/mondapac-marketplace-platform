import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { MarketingEmailConsentOf } from '../application/use-cases/marketing-email-consent-of.use-case';
import type { MarketingPushConsentOf } from '../application/use-cases/marketing-push-consent-of.use-case';
import type { ReadMarketingPushAudience } from '../application/use-cases/read-marketing-push-audience.use-case';
import type { ReadMarketingEmailAudience } from '../application/use-cases/read-marketing-email-audience.use-case';
import type { ReadNewMarketingEmailAgreements } from '../application/use-cases/read-new-marketing-email-agreements.use-case';
import type { SetPushConsent } from '../application/use-cases/set-push-consent.use-case';
import type { ViewPushConsent } from '../application/use-cases/view-push-consent.use-case';
import type { WithdrawMarketingEmailByLink } from '../application/use-cases/withdraw-marketing-email-by-link.use-case';
import type { LegalFacade } from '../contracts/legal.facade';
import type { EmailKind } from '../domain/marketing-consent';

/** The use cases behind the facade, one per method. */
export interface LegalFacadeUseCases {
  readonly marketingEmailConsentOf: MarketingEmailConsentOf;
  readonly readMarketingEmailAudience: ReadMarketingEmailAudience;
  readonly marketingPushConsentOf: MarketingPushConsentOf;
  readonly readMarketingPushAudience: ReadMarketingPushAudience;
  readonly withdrawMarketingEmailByLink: WithdrawMarketingEmailByLink;
  readonly readNewMarketingEmailAgreements: ReadNewMarketingEmailAgreements;
  readonly viewPushConsent: ViewPushConsent;
  readonly setPushConsent: SetPushConsent;
}

/**
 * The implementation of {@link LegalFacade}: each method passes the caller's `CallContext`
 * unchanged to one use case through `execute`, so the gate runs.
 */
export class LegalFacadeImplementation implements LegalFacade {
  constructor(private readonly useCases: LegalFacadeUseCases) {}

  marketingEmailConsentOf(context: CallContext, accountId: Id<'Account'>, kind: EmailKind) {
    return this.useCases.marketingEmailConsentOf.execute(context, { accountId, kind });
  }

  marketingEmailAudience(
    context: CallContext,
    page: Parameters<LegalFacade['marketingEmailAudience']>[1],
  ) {
    return this.useCases.readMarketingEmailAudience.execute(context, page);
  }

  withdrawMarketingEmailByLink(context: CallContext, accountId: Id<'Account'>) {
    return this.useCases.withdrawMarketingEmailByLink.execute(context, { accountId });
  }

  newMarketingEmailAgreements(
    context: CallContext,
    page: Parameters<LegalFacade['newMarketingEmailAgreements']>[1],
  ) {
    return this.useCases.readNewMarketingEmailAgreements.execute(context, page);
  }

  ownPushConsent(context: CallContext) {
    return this.useCases.viewPushConsent.execute(context, {});
  }

  setOwnPushConsent(
    context: CallContext,
    consent: Parameters<LegalFacade['setOwnPushConsent']>[1],
  ) {
    return this.useCases.setPushConsent.execute(context, consent);
  }

  marketingPushConsentOf(context: CallContext, accountId: Id<'Account'>, kind: EmailKind) {
    return this.useCases.marketingPushConsentOf.execute(context, { accountId, kind });
  }

  marketingPushAudience(
    context: CallContext,
    page: Parameters<LegalFacade['marketingPushAudience']>[1],
  ) {
    return this.useCases.readMarketingPushAudience.execute(context, page);
  }
}
