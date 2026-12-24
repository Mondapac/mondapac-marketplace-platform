import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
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
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { SHEET_WRITER } from '../../platform/list-export';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { IdentityModule } from '../identity';
import { ListsModule, registerLists } from '../lists';
import { PromotionsModule } from '../promotions';
import { CAMPAIGN_DISPLAY, StorefrontModule, type CampaignDisplayRegistry } from '../storefront';
import type { BudgetCheckDependencies } from './application/budget-check-flow';
import type { MarketingDependencies } from './application/marketing-dependencies';
import { CAMPAIGN_CONTENT } from './application/ports/campaign-content';
import { CAMPAIGN_OFFERS } from './application/ports/campaign-offers';
import { CAMPAIGN_REPOSITORY } from './application/ports/campaign.repository';
import { DELIVERY_ZONES } from './application/ports/delivery-zones';
import { MARKETING_POLICY } from './application/ports/marketing-policy';
import { OFFER_SPEND } from './application/ports/offer-spend';
import { OCCASION_DATES_REPOSITORY } from './application/ports/occasion-dates.repository';
import { MARKETING_LISTS } from './application/saved-filters/list-definitions';
import { CheckCampaignBudgets } from './application/use-cases/check-campaign-budgets.use-case';
import { ConfirmOccasionDates } from './application/use-cases/confirm-occasion-dates.use-case';
import { CountCampaigns } from './application/use-cases/count-campaigns.use-case';
import { CreateCampaign } from './application/use-cases/create-campaign.use-case';
import { DeleteCampaign } from './application/use-cases/delete-campaign.use-case';
import { EditCampaign } from './application/use-cases/edit-campaign.use-case';
import { EndCampaign } from './application/use-cases/end-campaign.use-case';
import { ExportCampaigns } from './application/use-cases/export-campaigns.use-case';
import { ListCampaigns } from './application/use-cases/list-campaigns.use-case';
import { ScheduleCampaign } from './application/use-cases/schedule-campaign.use-case';
import { SetCampaignContent } from './application/use-cases/set-campaign-content.use-case';
import { SetCampaignPromotions } from './application/use-cases/set-campaign-promotions.use-case';
import { UnscheduleCampaign } from './application/use-cases/unschedule-campaign.use-case';
import { ViewCampaignFormOptions } from './application/use-cases/view-campaign-form-options.use-case';
import { ViewCampaign } from './application/use-cases/view-campaign.use-case';
import { ViewContentTimesSystem } from './application/use-cases/view-content-times-system.use-case';
import { ViewContentTimes } from './application/use-cases/view-content-times.use-case';
import { ViewMarketingCalendar } from './application/use-cases/view-marketing-calendar.use-case';
import { MARKETING_PERMISSIONS } from './contracts/permissions';
import { MARKETING_STEP_UP_ACTIONS } from './contracts/step-up';
import { MARKETING_AUDIT_ACTIONS } from './domain/audit';
import { MARKETING_EVENTS } from './domain/events';
import { marketingProviders } from './infrastructure/marketing-providers';
import { AdminCampaignListController } from './presentation/admin-campaign-list.controller';
import { AdminCampaignsController } from './presentation/admin-campaigns.controller';
import { AdminMarketingCalendarController } from './presentation/admin-marketing-calendar.controller';
import { StorefrontCampaignTimes } from './presentation/storefront-campaign-times';
import { checkCampaignBudgetsJob } from './presentation/jobs/check-campaign-budgets.job';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: MarketingDependencies) => U;

const PORTS: readonly [keyof MarketingDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['campaigns', CAMPAIGN_REPOSITORY],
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
        ) as unknown as MarketingDependencies,
      ),
  };
}

/**
 * Marketing (marketing plan PR 4.1; docs/modules/marketing/notes.md): campaigns, one name, time,
 * goal and budget over some of the platform's promotions, and the occasion calendar. It reads
 * promotions through their campaign facade as the caller and never prices or starts one; only the
 * budget check stops them, as the system, when the campaign's budget is used up. The pages, popups,
 * slides and showcases of a campaign (PR 4.2) are read from storefront the same way. Buyers see
 * nothing of it but this: where the Market switches it on, storefront shows those popups, slides and
 * showcases only while a planned campaign that holds them runs.
 */
@Module({
  imports: [IdentityModule, ListsModule, PromotionsModule, StorefrontModule],
  controllers: [
    AdminCampaignListController,
    AdminCampaignsController,
    AdminMarketingCalendarController,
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
    ...[
      ListCampaigns,
      CountCampaigns,
      ExportCampaigns,
      ViewCampaign,
      ViewCampaignFormOptions,
      ViewMarketingCalendar,
      ConfirmOccasionDates,
      CreateCampaign,
      EditCampaign,
      ScheduleCampaign,
      UnscheduleCampaign,
      EndCampaign,
      DeleteCampaign,
      SetCampaignPromotions,
      SetCampaignContent,
      ViewContentTimes,
      ViewContentTimesSystem,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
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
  ],
})
export class MarketingModule {}
