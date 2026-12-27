import {
  Inject,
  Module,
  type FactoryProvider,
  type InjectionToken,
  type OnModuleInit,
} from '@nestjs/common';
import { TaxModule } from '../tax';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import {
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { SHEET_WRITER } from '../../platform/list-export';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { SubjectRateLimits } from '../../platform/rate-limit/subject-rate-limits';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { ACCOUNT_SOURCE_REGISTRY, CustomersModule, type AccountSourceRegistry } from '../customers';
import { CommissionPayoutsModule } from '../commission-payouts';
import { IdentityModule } from '../identity';
import { LegalModule } from '../legal';
import { ListsModule, registerLists } from '../lists';
import { PromotionsModule } from '../promotions';
import { SellersModule } from '../sellers';
import { CAMPAIGN_DISPLAY, StorefrontModule, type CampaignDisplayRegistry } from '../storefront';
import type { BudgetCheckDependencies } from './application/budget-check-flow';
import type { CampaignEmailDependencies } from './application/campaign-email-flow';
import type { EmailSendDependencies } from './application/campaign-email-send-flow';
import type { OrderSourceDependencies } from './application/order-source-flow';
import { CAMPAIGN_EMAIL_REPOSITORY } from './application/ports/campaign-email.repository';
import { EMAIL_AUDIENCE } from './application/ports/email-audience';
import { EMAIL_SAMPLE_LIMIT } from './application/ports/email-sample-limit';
import { TEXT_LANGUAGES } from './application/ports/text-languages';
import { CAMPAIGN_LINK_REPOSITORY } from './application/ports/campaign-link.repository';
import { CAMPAIGN_CONTENT } from './application/ports/campaign-content';
import { CAMPAIGN_OFFERS } from './application/ports/campaign-offers';
import { CAMPAIGN_REPOSITORY } from './application/ports/campaign.repository';
import { DELIVERY_ZONES } from './application/ports/delivery-zones';
import { MARKETING_POLICY, type MarketingPolicy } from './application/ports/marketing-policy';
import { PAYMENT_FEES } from './application/ports/payment-fees';
import { OFFER_SPEND } from './application/ports/offer-spend';
import { EARLIER_SOURCES } from './application/ports/earlier-sources';
import { SOURCE_REPOSITORY } from './application/ports/source.repository';
import { OCCASION_REPOSITORY } from './application/ports/occasion.repository';
import { OCCASION_DATES_REPOSITORY } from './application/ports/occasion-dates.repository';
import { MARKETING_LISTS } from './application/saved-filters/list-definitions';
import { ApproveCampaignEmail } from './application/use-cases/approve-campaign-email.use-case';
import { CountCampaignEmail } from './application/use-cases/count-campaign-email.use-case';
import { CreateCampaignEmail } from './application/use-cases/create-campaign-email.use-case';
import { DeleteCampaignEmail } from './application/use-cases/delete-campaign-email.use-case';
import { EditCampaignEmail } from './application/use-cases/edit-campaign-email.use-case';
import { ScheduleCampaignEmail } from './application/use-cases/schedule-campaign-email.use-case';
import { SendCampaignEmailSample } from './application/use-cases/send-campaign-email-sample.use-case';
import { StopCampaignEmail } from './application/use-cases/stop-campaign-email.use-case';
import { UnscheduleCampaignEmail } from './application/use-cases/unschedule-campaign-email.use-case';
import { ViewCampaignEmails } from './application/use-cases/view-campaign-emails.use-case';
import { SendCampaignEmails } from './application/use-cases/send-campaign-emails.use-case';
import { AddCampaignPartner } from './application/use-cases/add-campaign-partner.use-case';
import { CheckCampaignBudgets } from './application/use-cases/check-campaign-budgets.use-case';
import { ClaimOwnAccountSource } from './application/use-cases/claim-own-account-source.use-case';
import { ClaimOwnSellerSource } from './application/use-cases/claim-own-seller-source.use-case';
import { AddOccasion } from './application/use-cases/add-occasion.use-case';
import { EditOccasion } from './application/use-cases/edit-occasion.use-case';
import { RemoveOccasion } from './application/use-cases/remove-occasion.use-case';
import { ViewOccasions } from './application/use-cases/view-occasions.use-case';
import { ConfirmOccasionDates } from './application/use-cases/confirm-occasion-dates.use-case';
import { CountCampaigns } from './application/use-cases/count-campaigns.use-case';
import { CreateCampaignLink } from './application/use-cases/create-campaign-link.use-case';
import { CreateCampaign } from './application/use-cases/create-campaign.use-case';
import { DeleteCampaign } from './application/use-cases/delete-campaign.use-case';
import { EditCampaignLink } from './application/use-cases/edit-campaign-link.use-case';
import { EditCampaign } from './application/use-cases/edit-campaign.use-case';
import { EndCampaign } from './application/use-cases/end-campaign.use-case';
import { ExportCampaigns } from './application/use-cases/export-campaigns.use-case';
import { ListCampaigns } from './application/use-cases/list-campaigns.use-case';
import { OpenCampaignLink } from './application/use-cases/open-campaign-link.use-case';
import { RecordOrderSource } from './application/use-cases/record-order-source.use-case';
import { RemoveCampaignLink } from './application/use-cases/remove-campaign-link.use-case';
import { RemoveCampaignPartner } from './application/use-cases/remove-campaign-partner.use-case';
import { RenameCampaignPartner } from './application/use-cases/rename-campaign-partner.use-case';
import { MoveAccountSources } from './application/use-cases/move-account-sources.use-case';
import { ReadAccountSource } from './application/use-cases/read-account-source.use-case';
import { ReadOwnAccountSource } from './application/use-cases/read-own-account-source.use-case';
import { ReadSellerSource } from './application/use-cases/read-seller-source.use-case';
import { ScheduleCampaign } from './application/use-cases/schedule-campaign.use-case';
import { SetCampaignContent } from './application/use-cases/set-campaign-content.use-case';
import { SetCampaignPromotions } from './application/use-cases/set-campaign-promotions.use-case';
import { UnscheduleCampaign } from './application/use-cases/unschedule-campaign.use-case';
import { ViewLinkCounting } from './application/use-cases/view-link-counting.use-case';
import { ViewCampaignForReport } from './application/use-cases/view-campaign-for-report.use-case';
import { ViewOrderSourcesForReport } from './application/use-cases/view-order-sources-for-report.use-case';
import { ViewCampaignFormOptions } from './application/use-cases/view-campaign-form-options.use-case';
import { ViewCampaignLinks } from './application/use-cases/view-campaign-links.use-case';
import { ViewCampaign } from './application/use-cases/view-campaign.use-case';
import { ViewContentTimesSystem } from './application/use-cases/view-content-times-system.use-case';
import { ViewContentTimes } from './application/use-cases/view-content-times.use-case';
import { ViewPopupCampaigns } from './application/use-cases/view-popup-campaigns.use-case';
import { ViewShowcaseCampaigns } from './application/use-cases/view-showcase-campaigns.use-case';
import { ViewSlideCampaigns } from './application/use-cases/view-slide-campaigns.use-case';
import { ViewMarketingCalendar } from './application/use-cases/view-marketing-calendar.use-case';
import { CloseReferralRewards } from './application/use-cases/close-referral-rewards.use-case';
import { CAMPAIGN_MAIL_REGISTRY, CampaignMailRegistry } from './contracts/campaign-mail';
import { CAMPAIGN_PUSH_REGISTRY, CampaignPushRegistry } from './contracts/campaign-push';
import { DecideSellerReferral } from './application/use-cases/decide-seller-referral.use-case';
import { DrawOwnReferralLink } from './application/use-cases/draw-own-referral-link.use-case';
import { JoinByReferralCode } from './application/use-cases/join-by-referral-code.use-case';
import { OpenReferralCode } from './application/use-cases/open-referral-code.use-case';
import {
  CAMPAIGNS_AHEAD_READER,
  type CampaignsAheadReader,
} from './application/ports/campaigns-ahead.reader';
import { ListCampaignsAhead } from './application/use-cases/list-campaigns-ahead.use-case';
import { CountShopReferralsToReview } from './application/use-cases/count-referrals-to-review.use-case';
import { CountShopReferrals } from './application/use-cases/count-shop-referrals.use-case';
import { ExportShopReferrals } from './application/use-cases/export-shop-referrals.use-case';
import { ListShopReferrals } from './application/use-cases/list-shop-referrals.use-case';
import { PreviewReferralTerms } from './application/use-cases/preview-referral-terms.use-case';
import { PublishReferralTerms } from './application/use-cases/publish-referral-terms.use-case';
import { ViewOwnReferralProgress } from './application/use-cases/view-own-referral-progress.use-case';
import { ViewOwnReferralProgram } from './application/use-cases/view-own-referral-program.use-case';
import { ViewOwnReferrals } from './application/use-cases/view-own-referrals.use-case';
import { ViewReferralTerms } from './application/use-cases/view-referral-terms.use-case';
import { ViewShopReferralFigures } from './application/use-cases/view-shop-referral-figures.use-case';
import { ViewSellerReferral } from './application/use-cases/view-seller-referral.use-case';
import { CheckSellerReferrals } from './application/use-cases/check-seller-referrals.use-case';
import type { SellerReferralDependencies } from './application/seller-referral-dependencies';
import {
  REFERRAL_BANK_ACCOUNTS,
  REFERRAL_SALES,
  REFERRAL_SHOPS,
} from './application/ports/referral-facts';
import { GENERAL_COMMISSION } from './application/ports/general-commission';
import { REFERRAL_REWARDS } from './application/ports/referral-rewards';
import {
  REFERRAL_CODES,
  SELLER_REFERRAL_REPOSITORY,
} from './application/ports/seller-referral.repository';
import { AdminSellerReferralsController } from './presentation/admin-seller-referrals.controller';
import { AdminShopReferralListController } from './presentation/admin-shop-referral-list.controller';
import { checkSellerReferralsJob } from './presentation/jobs/check-seller-referrals.job';
import { SellerReferralCodeController } from './presentation/seller-referral-code.controller';
import { SellerReferralsController } from './presentation/seller-referrals.controller';
import { sellerReferralSubscriptions } from './presentation/subscribers/seller-referral.subscriptions';
import { MARKETING_ORDER_SOURCE_FACADE } from './contracts/marketing-order-source.facade';
import { MARKETING_REPORT_FACADE } from './contracts/marketing-report.facade';
import type { SourceDependencies } from './application/source-flow';
import {
  MARKETING_SOURCES_FACADE,
  type MarketingSourcesFacade,
} from './contracts/marketing-sources.facade';
import { MARKETING_PERMISSIONS } from './contracts/permissions';
import { MARKETING_STEP_UP_ACTIONS } from './contracts/step-up';
import { MARKETING_AUDIT_ACTIONS } from './domain/audit';
import { MARKETING_EVENTS } from './domain/events';
import { marketingProviders } from './infrastructure/marketing-providers';
import { AdminCampaignEmailsController } from './presentation/admin-campaign-emails.controller';
import { AdminCampaignLinksController } from './presentation/admin-campaign-links.controller';
import { AdminCampaignListController } from './presentation/admin-campaign-list.controller';
import { AdminCampaignsController } from './presentation/admin-campaigns.controller';
import { AdminContentCampaignsController } from './presentation/admin-content-campaigns.controller';
import { AdminOccasionsController } from './presentation/admin-occasions.controller';
import { AdminMarketingCalendarController } from './presentation/admin-marketing-calendar.controller';
import { CampaignLinksController } from './presentation/campaign-links.controller';
import { sendCampaignEmailsJob } from './presentation/jobs/send-campaign-emails.job';
import { checkCampaignBudgetsJob } from './presentation/jobs/check-campaign-budgets.job';
import { MarketingOrderSourceFacadeImplementation } from './presentation/marketing-order-source.facade';
import { MarketingReportFacadeImplementation } from './presentation/marketing-report.facade';
import { StorefrontCampaignTimes } from './presentation/storefront-campaign-times';
import { moveAccountSourcesJob } from './presentation/jobs/move-account-sources.job';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: CampaignEmailDependencies) => U;

const PORTS: readonly [keyof CampaignEmailDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['campaigns', CAMPAIGN_REPOSITORY],
  ['links', CAMPAIGN_LINK_REPOSITORY],
  ['emails', CAMPAIGN_EMAIL_REPOSITORY],
  ['mail', CAMPAIGN_MAIL_REGISTRY],
  ['push', CAMPAIGN_PUSH_REGISTRY],
  ['languages', TEXT_LANGUAGES],
  ['sampleLimit', EMAIL_SAMPLE_LIMIT],
  ['occasions', OCCASION_REPOSITORY],
  ['occasionDates', OCCASION_DATES_REPOSITORY],
  ['offers', CAMPAIGN_OFFERS],
  ['content', CAMPAIGN_CONTENT],
  ['zones', DELIVERY_ZONES],
  ['policy', MARKETING_POLICY],
  ['stepUp', STEP_UP_CONSUMER],
  ['audit', AUDIT_WRITER],
  ['sheetWriter', SHEET_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** Marks that marketing registered itself as the source of storefront's campaign display. */
const CAMPAIGN_DISPLAY_REGISTRATION = Symbol('MARKETING_CAMPAIGN_DISPLAY_REGISTRATION');

/** Every marketing use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as CampaignEmailDependencies,
      ),
  };
}

const REFERRAL_PORTS: readonly [keyof SellerReferralDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['referrals', SELLER_REFERRAL_REPOSITORY],
  ['sources', SOURCE_REPOSITORY],
  ['codes', REFERRAL_CODES],
  ['shops', REFERRAL_SHOPS],
  ['sales', REFERRAL_SALES],
  ['bankAccounts', REFERRAL_BANK_ACCOUNTS],
  ['rewards', REFERRAL_REWARDS],
  ['paymentFees', PAYMENT_FEES],
  ['generalCommission', GENERAL_COMMISSION],
  ['policy', MARKETING_POLICY],
  ['stepUp', STEP_UP_CONSUMER],
  ['audit', AUDIT_WRITER],
  ['outbox', OUTBOX_WRITER],
  ['sheetWriter', SHEET_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** The use cases of the shop referral (PR 3.5) share one dependency object too. */
function referralUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: SellerReferralDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...REFERRAL_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          REFERRAL_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as SellerReferralDependencies,
      ),
  };
}

/** The source use cases: their own, smaller dependency set. */
function sourceUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: SourceDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, UNIT_OF_WORK, SOURCE_REPOSITORY, EARLIER_SOURCES, CLOCK],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: SourceDependencies['unitOfWork'],
      sources: SourceDependencies['sources'],
      earlier: SourceDependencies['earlier'],
      clock: SourceDependencies['clock'],
    ) => new type(gate, { unitOfWork, sources, earlier, clock }),
  };
}

/**
 * Marketing (marketing plan PR 4.1; docs/modules/marketing/notes.md): campaigns, one name, time,
 * goal and budget over some of the platform's promotions, and the occasion calendar. It reads
 * promotions through their campaign facade as the caller and never prices or starts one; only the
 * budget check stops them, as the system, when the campaign's budget is used up. The pages, popups,
 * slides and showcases of a campaign (PR 4.2) are read from storefront the same way; where the
 * Market switches it on, storefront shows those popups, slides and showcases to buyers only while a
 * planned campaign that holds them runs.
 * Its links open a page of the buyer site, and checkout tells it where an order came from (PR 4.3).
 * Reporting asks it which orders and promotions are a campaign's, for the report (PR 4.4).
 *
 * Its emails (PR 5.3) go to customers who agreed (`legal`), narrowed by a group (`customers`), and are
 * sent by notifications, which joins the campaign mail registry at start and so is never imported.
 *
 * It also owns who brought each buyer account and each shop (PR 3.2; ADR-0065). `customers` and
 * `promotions`, which it imports, claim a source through the registry it joins at start. A shop
 * that invites another (PR 3.5) claims here; `MarketingPaymentsModule` binds the one read of payments.
 */
@Module({
  imports: [
    CommissionPayoutsModule,
    CustomersModule,
    IdentityModule,
    LegalModule,
    ListsModule,
    PromotionsModule,
    SellersModule,
    StorefrontModule,
    TaxModule,
  ],
  controllers: [
    AdminCampaignListController,
    AdminCampaignsController,
    AdminContentCampaignsController,
    AdminMarketingCalendarController,
    AdminOccasionsController,
    AdminCampaignLinksController,
    AdminCampaignEmailsController,
    CampaignLinksController,
    AdminSellerReferralsController,
    AdminShopReferralListController,
    SellerReferralsController,
    SellerReferralCodeController,
  ],
  providers: [
    PersistenceModule.auditWriterFor('marketing'),
    PersistenceModule.outboxWriterFor('marketing'),
    registerEvents('marketing', MARKETING_EVENTS),
    registerAuditActions('marketing', MARKETING_AUDIT_ACTIONS),
    registerPermissions('marketing', MARKETING_PERMISSIONS),
    registerStepUpActions('marketing', MARKETING_STEP_UP_ACTIONS),
    registerLists('marketing', MARKETING_LISTS),
    ...marketingProviders,
    SubjectRateLimits,
    { provide: CAMPAIGN_MAIL_REGISTRY, useFactory: () => new CampaignMailRegistry() },
    { provide: CAMPAIGN_PUSH_REGISTRY, useFactory: () => new CampaignPushRegistry() },
    ...[
      ListCampaigns,
      CountCampaigns,
      ExportCampaigns,
      ViewCampaign,
      ViewCampaignFormOptions,
      ViewMarketingCalendar,
      ConfirmOccasionDates,
      ViewOccasions,
      AddOccasion,
      EditOccasion,
      RemoveOccasion,
      CreateCampaign,
      EditCampaign,
      ScheduleCampaign,
      UnscheduleCampaign,
      EndCampaign,
      DeleteCampaign,
      SetCampaignPromotions,
      ViewCampaignLinks,
      ViewCampaignForReport,
      ViewOrderSourcesForReport,
      CreateCampaignLink,
      EditCampaignLink,
      RemoveCampaignLink,
      AddCampaignPartner,
      RenameCampaignPartner,
      RemoveCampaignPartner,
      SetCampaignContent,
      ViewContentTimes,
      ViewContentTimesSystem,
      ViewPopupCampaigns,
      ViewSlideCampaigns,
      ViewShowcaseCampaigns,
      ApproveCampaignEmail,
      CountCampaignEmail,
      CreateCampaignEmail,
      DeleteCampaignEmail,
      EditCampaignEmail,
      ScheduleCampaignEmail,
      SendCampaignEmailSample,
      StopCampaignEmail,
      UnscheduleCampaignEmail,
      ViewCampaignEmails,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    ...[OpenCampaignLink, RecordOrderSource, ViewLinkCounting].map((type) => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        CAMPAIGN_LINK_REPOSITORY,
        SOURCE_REPOSITORY,
        MARKETING_POLICY,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: OrderSourceDependencies['unitOfWork'],
        links: OrderSourceDependencies['links'],
        sources: OrderSourceDependencies['sources'],
        policy: OrderSourceDependencies['policy'],
        clock: OrderSourceDependencies['clock'],
      ) => new type(gate, { unitOfWork, links, sources, policy, clock }),
    })),
    {
      provide: MARKETING_ORDER_SOURCE_FACADE,
      inject: [RecordOrderSource],
      useFactory: (record: RecordOrderSource) =>
        new MarketingOrderSourceFacadeImplementation(record),
    },
    {
      provide: ListCampaignsAhead,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, CAMPAIGNS_AHEAD_READER, MARKETING_POLICY],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        counts: CampaignsAheadReader,
        policy: MarketingPolicy,
      ) => new ListCampaignsAhead(gate, { unitOfWork, counts, policy }),
    },
    {
      provide: MARKETING_REPORT_FACADE,
      inject: [
        ViewCampaignForReport,
        ViewOrderSourcesForReport,
        CountShopReferralsToReview,
        ViewShopReferralFigures,
        ListCampaignsAhead,
      ],
      useFactory: (
        view: ViewCampaignForReport,
        orderSources: ViewOrderSourcesForReport,
        heldReferrals: CountShopReferralsToReview,
        shopReferrals: ViewShopReferralFigures,
        ahead: ListCampaignsAhead,
      ) =>
        new MarketingReportFacadeImplementation(
          view,
          orderSources,
          heldReferrals,
          shopReferrals,
          ahead,
        ),
    },
    {
      provide: CheckCampaignBudgets,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        CAMPAIGN_REPOSITORY,
        OFFER_SPEND,
        OUTBOX_WRITER,
        ID_GENERATOR,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: BudgetCheckDependencies['unitOfWork'],
        campaigns: BudgetCheckDependencies['campaigns'],
        spend: BudgetCheckDependencies['spend'],
        outbox: BudgetCheckDependencies['outbox'],
        ids: BudgetCheckDependencies['ids'],
        clock: BudgetCheckDependencies['clock'],
      ) => new CheckCampaignBudgets(gate, { unitOfWork, campaigns, spend, outbox, ids, clock }),
    },
    {
      provide: CAMPAIGN_DISPLAY_REGISTRATION,
      inject: [CAMPAIGN_DISPLAY, ViewContentTimes, ViewContentTimesSystem],
      useFactory: (
        registry: CampaignDisplayRegistry,
        view: ViewContentTimes,
        viewSystem: ViewContentTimesSystem,
      ) => {
        registry.register(new StorefrontCampaignTimes(view, viewSystem));
        return true;
      },
    },
    registerJobsFrom('marketing', [CheckCampaignBudgets], (check: CheckCampaignBudgets) => [
      checkCampaignBudgetsJob(check),
    ]),
    {
      provide: SendCampaignEmails,
      inject: [USE_CASE_GATE, EMAIL_AUDIENCE, ...PORTS.map(([, token]) => token)],
      useFactory: (
        gate: UseCaseGate,
        audience: EmailSendDependencies['audience'],
        ...values: unknown[]
      ) =>
        new SendCampaignEmails(gate, {
          ...(Object.fromEntries(
            PORTS.map(([name], index) => [name, values[index]]),
          ) as unknown as CampaignEmailDependencies),
          audience,
        }),
    },
    registerJobsFrom('marketing', [SendCampaignEmails], (send: SendCampaignEmails) => [
      sendCampaignEmailsJob(send),
    ]),
    sourceUseCaseProvider(ClaimOwnAccountSource),
    sourceUseCaseProvider(ReadOwnAccountSource),
    sourceUseCaseProvider(ReadAccountSource),
    sourceUseCaseProvider(ClaimOwnSellerSource),
    sourceUseCaseProvider(ReadSellerSource),
    sourceUseCaseProvider(MoveAccountSources),
    registerJobsFrom('marketing', [MoveAccountSources], (move: MoveAccountSources) => [
      moveAccountSourcesJob(move),
    ]),
    referralUseCaseProvider(ViewReferralTerms),
    referralUseCaseProvider(PreviewReferralTerms),
    referralUseCaseProvider(ListShopReferrals),
    referralUseCaseProvider(CountShopReferrals),
    referralUseCaseProvider(CountShopReferralsToReview),
    referralUseCaseProvider(ViewShopReferralFigures),
    referralUseCaseProvider(ExportShopReferrals),
    referralUseCaseProvider(PublishReferralTerms),
    referralUseCaseProvider(ViewSellerReferral),
    referralUseCaseProvider(DecideSellerReferral),
    referralUseCaseProvider(ViewOwnReferrals),
    referralUseCaseProvider(ViewOwnReferralProgram),
    referralUseCaseProvider(DrawOwnReferralLink),
    referralUseCaseProvider(ViewOwnReferralProgress),
    referralUseCaseProvider(JoinByReferralCode),
    referralUseCaseProvider(OpenReferralCode),
    referralUseCaseProvider(CheckSellerReferrals),
    registerJobsFrom('marketing', [CheckSellerReferrals], (check: CheckSellerReferrals) => [
      checkSellerReferralsJob(check),
    ]),
    referralUseCaseProvider(CloseReferralRewards),
    registerSubscriptionsFrom('marketing', [CloseReferralRewards], (close: CloseReferralRewards) =>
      sellerReferralSubscriptions(close),
    ),
    {
      provide: MARKETING_SOURCES_FACADE,
      inject: [ClaimOwnSellerSource, ReadSellerSource],
      useFactory: (
        claim: ClaimOwnSellerSource,
        read: ReadSellerSource,
      ): MarketingSourcesFacade => ({
        claimOwnSellerSource: (context, referringSellerId) =>
          claim.execute(context, { referringSellerId }),
        sellerSourceOf: (context, sellerId) => read.execute(context, { sellerId }),
      }),
    },
  ],
  // REFERRAL_BANK_ACCOUNTS is for the binding module of the same folder only.
  exports: [
    MARKETING_ORDER_SOURCE_FACADE,
    CAMPAIGN_MAIL_REGISTRY,
    CAMPAIGN_PUSH_REGISTRY,
    MARKETING_REPORT_FACADE,
    MARKETING_SOURCES_FACADE,
    REFERRAL_BANK_ACCOUNTS,
  ],
})
export class MarketingModule implements OnModuleInit {
  constructor(
    @Inject(ACCOUNT_SOURCE_REGISTRY) private readonly accountSources: AccountSourceRegistry,
    private readonly claim: ClaimOwnAccountSource,
    private readonly own: ReadOwnAccountSource,
    private readonly read: ReadAccountSource,
  ) {}

  /** `customers` and `promotions` claim through the registry, so neither imports marketing. */
  onModuleInit(): void {
    this.accountSources.register({
      ownSource: (context) => this.own.execute(context, {}),
      claimOwn: (context, source) => this.claim.execute(context, source),
      sourceOf: (context, accountId) => this.read.execute(context, { accountId }),
    });
  }
}
