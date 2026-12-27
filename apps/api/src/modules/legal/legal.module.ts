import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { CLOCK } from '../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import type { LegalDependencies } from './application/legal-dependencies';
import { CONSENT_POLICY } from './application/ports/consent-policy';
import { MARKETING_CONSENT_REPOSITORY } from './application/ports/marketing-consent.repository';
import { SELLER_ACCEPTANCE_REPOSITORY } from './application/ports/seller-acceptance.repository';
import type { SellerAcceptanceDependencies } from './application/seller-acceptance-flow';
import { AcceptSellerDocuments } from './application/use-cases/accept-seller-documents.use-case';
import { AcceptSellerTerms } from './application/use-cases/accept-seller-terms.use-case';
import { SellerTermsAcceptedBy } from './application/use-cases/seller-terms-accepted-by.use-case';
import { EraseSellerAcceptances } from './application/use-cases/erase-seller-acceptances.use-case';
import { AdminSellerAcceptance } from './application/use-cases/admin-seller-acceptance.use-case';
import { ViewSellerDocuments } from './application/use-cases/view-seller-documents.use-case';
import { MarketingEmailConsentOf } from './application/use-cases/marketing-email-consent-of.use-case';
import { MarketingPushConsentOf } from './application/use-cases/marketing-push-consent-of.use-case';
import { ReadMarketingPushAudience } from './application/use-cases/read-marketing-push-audience.use-case';
import { ReadNewMarketingEmailAgreements } from './application/use-cases/read-new-marketing-email-agreements.use-case';
import { ReadMarketingEmailAudience } from './application/use-cases/read-marketing-email-audience.use-case';
import { SetEmailPreferences } from './application/use-cases/set-email-preferences.use-case';
import { SetPushConsent } from './application/use-cases/set-push-consent.use-case';
import { ViewEmailPreferences } from './application/use-cases/view-email-preferences.use-case';
import { ViewPushConsent } from './application/use-cases/view-push-consent.use-case';
import { WithdrawMarketingEmailByLink } from './application/use-cases/withdraw-marketing-email-by-link.use-case';
import { AdminCustomerConsentHistory } from './application/use-cases/admin-customer-consent-history.use-case';
import { AdminCustomerConsent } from './application/use-cases/admin-customer-consent.use-case';
import { CUSTOMER_CONSENT_FACADE } from './contracts/customer-consent.facade';
import { LEGAL_PAGE_VERSIONS } from './contracts/legal-page-versions';
import { LEGAL_FACADE } from './contracts/legal.facade';
import { LEGAL_PERMISSIONS } from './contracts/permissions';
import { SELLER_ACCEPTANCE_FACADE } from './contracts/seller-acceptance.facade';
import { LEGAL_EVENTS } from './domain/events';
import { CustomerConsentFacadeImplementation } from './presentation/customer-consent.facade';
import { legalProviders } from './infrastructure/legal-providers';
import { EmailPreferencesController } from './presentation/email-preferences.controller';
import { LegalFacadeImplementation } from './presentation/legal.facade';
import { SellerAcceptanceFacadeImplementation } from './presentation/seller-acceptance.facade';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: LegalDependencies) => U;

const PORTS: readonly [keyof LegalDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['consents', MARKETING_CONSENT_REPOSITORY],
  ['policy', CONSENT_POLICY],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
  ['outbox', OUTBOX_WRITER],
];

/** Every legal use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as LegalDependencies,
      ),
  };
}

const SELLER_ACCEPTANCE_PORTS: readonly [keyof SellerAcceptanceDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['acceptances', SELLER_ACCEPTANCE_REPOSITORY],
  ['pages', LEGAL_PAGE_VERSIONS],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** The use cases of the seller's acceptances share their own dependency object. */
function sellerAcceptanceProvider<U>(
  type: new (gate: UseCaseGate, deps: SellerAcceptanceDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...SELLER_ACCEPTANCE_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          SELLER_ACCEPTANCE_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as SellerAcceptanceDependencies,
      ),
  };
}

/**
 * Legal: the records the platform keeps for the law (ADR-0020 decision 5). So far the marketing
 * consent (personalization package 1b, customers package 4): a customer's express opt-in to
 * marketing email and every change of it, with its source. notifications asks it before a
 * marketing send and withdraws it through the one-click unsubscribe link. Its permission key is
 * `legal.customer-consent.view`: the admin's read of a customer's consent on the customer page.
 * Since customers phase 2b, part 4, every change is announced in legal's outbox as
 * `legal.marketing-consent-changed.v1` (account and channel, never the value).
 *
 * And the seller's acceptance of the Seller terms and the licence statement (VER-11): who accepted
 * which version, when, for which seller, append-only. Storefront owns the text of the terms and
 * registers itself in `LEGAL_PAGE_VERSIONS` to say which version is published.
 */
@Module({
  controllers: [EmailPreferencesController],
  providers: [
    PersistenceModule.outboxWriterFor('legal'),
    registerEvents('legal', LEGAL_EVENTS),
    ...legalProviders,
    ...[
      ViewEmailPreferences,
      SetEmailPreferences,
      MarketingEmailConsentOf,
      ReadMarketingEmailAudience,
      ReadNewMarketingEmailAgreements,
      WithdrawMarketingEmailByLink,
      // Marketing plan PR 5.5: notifications on the customer's devices.
      ViewPushConsent,
      SetPushConsent,
      MarketingPushConsentOf,
      ReadMarketingPushAudience,
      // Customers management phase 2b: the admin's reads of one customer's consent.
      AdminCustomerConsent,
      AdminCustomerConsentHistory,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    sellerAcceptanceProvider(ViewSellerDocuments),
    sellerAcceptanceProvider(AcceptSellerDocuments),
    sellerAcceptanceProvider(AdminSellerAcceptance),
    sellerAcceptanceProvider(EraseSellerAcceptances),
    sellerAcceptanceProvider(AcceptSellerTerms),
    sellerAcceptanceProvider(SellerTermsAcceptedBy),
    {
      provide: SELLER_ACCEPTANCE_FACADE,
      inject: [
        ViewSellerDocuments,
        AcceptSellerDocuments,
        AdminSellerAcceptance,
        EraseSellerAcceptances,
        AcceptSellerTerms,
        SellerTermsAcceptedBy,
      ],
      useFactory: (
        view: ViewSellerDocuments,
        accept: AcceptSellerDocuments,
        admin: AdminSellerAcceptance,
        erase: EraseSellerAcceptances,
        acceptTerms: AcceptSellerTerms,
        acceptedBy: SellerTermsAcceptedBy,
      ) =>
        new SellerAcceptanceFacadeImplementation(
          view,
          accept,
          admin,
          erase,
          acceptTerms,
          acceptedBy,
        ),
    },
    {
      provide: LEGAL_FACADE,
      inject: [
        MarketingEmailConsentOf,
        ReadMarketingEmailAudience,
        WithdrawMarketingEmailByLink,
        ReadNewMarketingEmailAgreements,
        ViewPushConsent,
        SetPushConsent,
        MarketingPushConsentOf,
        ReadMarketingPushAudience,
      ],
      useFactory: (
        marketingEmailConsentOf: MarketingEmailConsentOf,
        readMarketingEmailAudience: ReadMarketingEmailAudience,
        withdrawMarketingEmailByLink: WithdrawMarketingEmailByLink,
        readNewMarketingEmailAgreements: ReadNewMarketingEmailAgreements,
        viewPushConsent: ViewPushConsent,
        setPushConsent: SetPushConsent,
        marketingPushConsentOf: MarketingPushConsentOf,
        readMarketingPushAudience: ReadMarketingPushAudience,
      ) =>
        new LegalFacadeImplementation({
          marketingEmailConsentOf,
          readMarketingEmailAudience,
          withdrawMarketingEmailByLink,
          readNewMarketingEmailAgreements,
          viewPushConsent,
          setPushConsent,
          marketingPushConsentOf,
          readMarketingPushAudience,
        }),
    },
    {
      provide: CUSTOMER_CONSENT_FACADE,
      inject: [AdminCustomerConsent, AdminCustomerConsentHistory],
      useFactory: (consent: AdminCustomerConsent, history: AdminCustomerConsentHistory) =>
        new CustomerConsentFacadeImplementation(consent, history),
    },
    registerPermissions('legal', LEGAL_PERMISSIONS),
  ],
  exports: [LEGAL_FACADE, CUSTOMER_CONSENT_FACADE, SELLER_ACCEPTANCE_FACADE, LEGAL_PAGE_VERSIONS],
})
export class LegalModule {}
