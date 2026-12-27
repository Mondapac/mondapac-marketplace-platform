import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { CLOCK } from '../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { RETENTION_PERIODS } from '../../platform/retention/retention-periods';
import { engagementRetentionCountersProvider } from './infrastructure/engagement-retention-counters';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { SellersModule } from '../sellers';
import { POPUP_STATS, StorefrontModule, type PopupStatsRegistry } from '../storefront';
import { PUBLISHED_STORES } from './application/ports/published-stores';
import { STORE_FOLLOW_REPOSITORY } from './application/ports/store-follow.repository';
import { FollowStore } from './application/use-cases/follow-store.use-case';
import { FollowedAmong } from './application/use-cases/followed-among.use-case';
import { FollowsOfAccount } from './application/use-cases/follows-of-account.use-case';
import { ListMyStores } from './application/use-cases/list-my-stores.use-case';
import { OwnFollowedAmong } from './application/use-cases/own-followed-among.use-case';
import { UnfollowStore } from './application/use-cases/unfollow-store.use-case';
import { ViewStoreFollow } from './application/use-cases/view-store-follow.use-case';
import { ENGAGEMENT_EVENTS } from './domain/store-follow';
import { StoreFollowsController } from './presentation/store-follows.controller';
import type { BlockCountDependencies } from './application/block-count-flow';
import type { EngagementDependencies } from './application/engagement-dependencies';
import { BLOCK_COUNT_REPOSITORY } from './application/ports/block-count.repository';
import { SERVED_PLACEMENTS } from './application/ports/served-placements';
import { PurgeExpiredBlockCounts } from './application/use-cases/purge-expired-block-counts.use-case';
import { ViewBlockStats } from './application/use-cases/view-block-stats.use-case';
import type { ShowcaseCountDependencies } from './application/showcase-count-flow';
import { LIVE_SHOWCASE_IDS } from './application/ports/live-showcases';
import { SHOWCASE_COUNT_REPOSITORY } from './application/ports/showcase-count.repository';
import { PurgeExpiredShowcaseCounts } from './application/use-cases/purge-expired-showcase-counts.use-case';
import { RecordShowcaseEvents } from './application/use-cases/record-showcase-events.use-case';
import { ViewShowcaseStats } from './application/use-cases/view-showcase-stats.use-case';
import { AdminShowcaseStatsController } from './presentation/admin-showcase-stats.controller';
import { ShowcaseEventsController } from './presentation/showcase-events.controller';
import { purgeExpiredShowcaseCountsJob } from './presentation/jobs/purge-expired-showcase-counts.job';
import type { SliderCountDependencies } from './application/slider-count-flow';
import { LIVE_SLIDE_IDS } from './application/ports/live-slides';
import { SLIDER_COUNT_REPOSITORY } from './application/ports/slider-count.repository';
import { PurgeExpiredSliderCounts } from './application/use-cases/purge-expired-slider-counts.use-case';
import { RecordSliderEvents } from './application/use-cases/record-slider-events.use-case';
import { ViewSliderStats } from './application/use-cases/view-slider-stats.use-case';
import { AdminSliderStatsController } from './presentation/admin-slider-stats.controller';
import { SliderEventsController } from './presentation/slider-events.controller';
import { purgeExpiredSliderCountsJob } from './presentation/jobs/purge-expired-slider-counts.job';
import type { PopupCountDependencies } from './application/popup-count-flow';
import type { SignUpCountDependencies } from './application/sign-up-count-flow';
import { LIVE_POPUP_VERSION } from './application/ports/live-popup';
import { POPUP_COUNT_REPOSITORY } from './application/ports/popup-count.repository';
import { SIGN_UP_COUNT_REPOSITORY } from './application/ports/sign-up-count.repository';
import { PurgeExpiredSignUpCounts } from './application/use-cases/purge-expired-sign-up-counts.use-case';
import { RecordSignUpStep } from './application/use-cases/record-sign-up-step.use-case';
import { SignUpStepsController } from './presentation/sign-up-steps.controller';
import { purgeExpiredSignUpCountsJob } from './presentation/jobs/purge-expired-sign-up-counts.job';
import { PurgeExpiredPopupCounts } from './application/use-cases/purge-expired-popup-counts.use-case';
import { RecordPopupEvent } from './application/use-cases/record-popup-event.use-case';
import { ViewPopupStats } from './application/use-cases/view-popup-stats.use-case';
import { AdminPopupStatsController } from './presentation/admin-popup-stats.controller';
import { PopupEventsController } from './presentation/popup-events.controller';
import { purgeExpiredPopupCountsJob } from './presentation/jobs/purge-expired-popup-counts.job';
import { RecordBlockEvents } from './application/use-cases/record-block-events.use-case';
import { BEHAVIOUR_EVENT_REPOSITORY } from './application/ports/behaviour-event.repository';
import { ENGAGEMENT_GUEST_TOKENS } from './application/ports/guest-tokens';
import { PERSONALIZATION_SETTING_REPOSITORY } from './application/ports/personalization-setting.repository';
import { CountShoppingFunnel } from './application/use-cases/count-shopping-funnel.use-case';
import { CountSignUpGuests } from './application/use-cases/count-sign-up-guests.use-case';
import { CountSearchShoppers } from './application/use-cases/count-search-shoppers.use-case';
import { ForgetAccount } from './application/use-cases/forget-account.use-case';
import { PurgeExpiredEvents } from './application/use-cases/purge-expired-events.use-case';
import { RecentViewsOfGuest } from './application/use-cases/recent-views-guest.use-case';
import { RecentViewsOfCustomer } from './application/use-cases/recent-views.use-case';
import { RecordEvent } from './application/use-cases/record-event.use-case';
import { RecordGuestEvent } from './application/use-cases/record-guest-event.use-case';
import { SetPersonalization } from './application/use-cases/set-personalization.use-case';
import { ViewPersonalization } from './application/use-cases/view-personalization.use-case';
import { AdminCustomerBehaviour } from './application/use-cases/admin-customer-behaviour.use-case';
import { AdminCustomerCartAdditions } from './application/use-cases/admin-customer-cart-additions.use-case';
import { CUSTOMER_BEHAVIOUR_FACADE } from './contracts/customer-behaviour.facade';
import { ENGAGEMENT_FACADE } from './contracts/engagement.facade';
import { ENGAGEMENT_PERMISSIONS } from './contracts/permissions';
import { CustomerBehaviourFacadeImplementation } from './presentation/customer-behaviour.facade';
import { StorefrontPopupStats } from './infrastructure/storefront-popup-stats';
import { engagementProviders } from './infrastructure/engagement-providers';
import { BehaviourEventsController } from './presentation/behaviour-events.controller';
import { AdminBlockStatsController } from './presentation/admin-block-stats.controller';
import { BlockEventsController } from './presentation/block-events.controller';
import { purgeExpiredBlockCountsJob } from './presentation/jobs/purge-expired-block-counts.job';
import { EngagementFacadeImplementation } from './presentation/engagement.facade';
import { purgeExpiredEventsJob } from './presentation/jobs/purge-expired-events.job';
import { PersonalizationController } from './presentation/personalization.controller';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: EngagementDependencies) => U;

const PORTS: readonly [keyof EngagementDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['events', BEHAVIOUR_EVENT_REPOSITORY],
  ['settings', PERSONALIZATION_SETTING_REPOSITORY],
  ['guestTokens', ENGAGEMENT_GUEST_TOKENS],
  ['follows', STORE_FOLLOW_REPOSITORY],
  ['stores', PUBLISHED_STORES],
  ['outbox', OUTBOX_WRITER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
  ['retention', RETENTION_PERIODS],
];

const BLOCK_PORTS: readonly [keyof BlockCountDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['counts', BLOCK_COUNT_REPOSITORY],
  ['served', SERVED_PLACEMENTS],
  ['clock', CLOCK],
];

type BlockUseCaseClass<U> = new (gate: UseCaseGate, deps: BlockCountDependencies) => U;

/** The block-count use cases share a smaller dependency object (package 1d-3). */
function blockUseCaseProvider<U>(type: BlockUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...BLOCK_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          BLOCK_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as BlockCountDependencies,
      ),
  };
}

const SHOWCASE_PORTS: readonly [keyof ShowcaseCountDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['showcaseCounts', SHOWCASE_COUNT_REPOSITORY],
  ['liveShowcases', LIVE_SHOWCASE_IDS],
  ['clock', CLOCK],
];

type ShowcaseUseCaseClass<U> = new (gate: UseCaseGate, deps: ShowcaseCountDependencies) => U;

/** The showcase-count use cases share their own small dependency object (showcases phase 5). */
function showcaseUseCaseProvider<U>(type: ShowcaseUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...SHOWCASE_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          SHOWCASE_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as ShowcaseCountDependencies,
      ),
  };
}

const SLIDER_PORTS: readonly [keyof SliderCountDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['sliderCounts', SLIDER_COUNT_REPOSITORY],
  ['liveSlides', LIVE_SLIDE_IDS],
  ['clock', CLOCK],
];

type SliderUseCaseClass<U> = new (gate: UseCaseGate, deps: SliderCountDependencies) => U;

/** The slider-count use cases share their own small dependency object (slider PR 4.1). */
function sliderUseCaseProvider<U>(type: SliderUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...SLIDER_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          SLIDER_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as SliderCountDependencies,
      ),
  };
}

const POPUP_PORTS: readonly [keyof PopupCountDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['popupCounts', POPUP_COUNT_REPOSITORY],
  ['livePopup', LIVE_POPUP_VERSION],
  ['clock', CLOCK],
];

const SIGN_UP_PORTS: readonly [keyof SignUpCountDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['signUpCounts', SIGN_UP_COUNT_REPOSITORY],
  ['livePopup', LIVE_POPUP_VERSION],
  ['clock', CLOCK],
];

type SignUpUseCaseClass<U> = new (gate: UseCaseGate, deps: SignUpCountDependencies) => U;

/** The use cases of the guest sign-up popup's counts share their own small dependency object. */
function signUpUseCaseProvider<U>(type: SignUpUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...SIGN_UP_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          SIGN_UP_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as SignUpCountDependencies,
      ),
  };
}

/** Marks that engagement registered itself as the source of storefront's popup numbers. */
const POPUP_STATS_REGISTRATION = Symbol('ENGAGEMENT_POPUP_STATS_REGISTRATION');

type PopupUseCaseClass<U> = new (gate: UseCaseGate, deps: PopupCountDependencies) => U;

/** The popup-count use cases share their own small dependency object (popup upgrade PR 2.1). */
function popupUseCaseProvider<U>(type: PopupUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...POPUP_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          POPUP_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PopupCountDependencies,
      ),
  };
}

/** Every engagement use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as EngagementDependencies,
      ),
  };
}

/**
 * Engagement: the shopping behaviour behind personalization (package 1a; owner decisions 4 and
 * 5 of 2026-10-18). Records what a shopper viewed, searched for or added to the cart, by ids, for
 * a signed-in customer (12 months) or a guest cookie (30 days); the daily job deletes what is past
 * its retention. The customer can switch it off, which deletes what was recorded. One permission
 * key, `engagement.customer-behaviour.view`, for the admin's customer page (customers management
 * phase 2b: counts and ids, never the search text). Phase 3 of customers management adds store
 * follows (`customers/me/followed-stores`) and publishes `engagement.store-followed.v1` and
 * `store-unfollowed.v1`. Package 1d-3: anonymous, aggregate-only daily counts of how often each
 * storefront block was shown and clicked (no person, cookie or address; 13 months), counted only
 * for placements storefront serves now, read by admins holding storefront's `storefront.page.stats`.
 * Showcases phase 5: the same kind of counts per showcase of the library (counted only while it is
 * live), read by admins holding `storefront.showcase.read`. Slider PR 4.1: the same per slide of a
 * slider and screen class (counted only while the slide is on the site), read by admins holding
 * `storefront.slide.read`. Popup upgrade PR 2.1: shown, used and closed per popup and screen class
 * (counted only for the live version), read by admins holding `storefront.popup.read`. Guest sign-up
 * PR 1.2: the steps of the sign-up popup per group of its comparison test and screen class.
 */
@Module({
  imports: [StorefrontModule, SellersModule],
  controllers: [
    StoreFollowsController,
    BehaviourEventsController,
    PersonalizationController,
    BlockEventsController,
    AdminBlockStatsController,
    ShowcaseEventsController,
    AdminShowcaseStatsController,
    SliderEventsController,
    AdminSliderStatsController,
    PopupEventsController,
    AdminPopupStatsController,
    SignUpStepsController,
  ],
  providers: [
    engagementRetentionCountersProvider,
    PersistenceModule.outboxWriterFor('engagement'),
    registerEvents('engagement', ENGAGEMENT_EVENTS),
    ...engagementProviders,
    ...[
      RecordEvent,
      RecordGuestEvent,
      ViewPersonalization,
      SetPersonalization,
      PurgeExpiredEvents,
      ForgetAccount,
      RecentViewsOfCustomer,
      RecentViewsOfGuest,
      // Customers management phase 2b: the admin's reads of one customer's behaviour.
      AdminCustomerBehaviour,
      AdminCustomerCartAdditions,
      FollowStore,
      UnfollowStore,
      ViewStoreFollow,
      ListMyStores,
      FollowedAmong,
      OwnFollowedAmong,
      FollowsOfAccount,
      // Dashboards v2, phase 2: the shopping funnel's counts for reporting's nightly snapshot.
      CountShoppingFunnel,
      // Dashboards v2, phase 2: the zero-result searchers' counts for the same snapshot.
      CountSearchShoppers,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    ...[RecordBlockEvents, PurgeExpiredBlockCounts, ViewBlockStats].map((type) =>
      blockUseCaseProvider(type as BlockUseCaseClass<unknown>),
    ),
    ...[RecordShowcaseEvents, PurgeExpiredShowcaseCounts, ViewShowcaseStats].map((type) =>
      showcaseUseCaseProvider(type as ShowcaseUseCaseClass<unknown>),
    ),
    ...[RecordSliderEvents, PurgeExpiredSliderCounts, ViewSliderStats].map((type) =>
      sliderUseCaseProvider(type as SliderUseCaseClass<unknown>),
    ),
    ...[RecordPopupEvent, PurgeExpiredPopupCounts, ViewPopupStats].map((type) =>
      popupUseCaseProvider(type as PopupUseCaseClass<unknown>),
    ),
    ...[RecordSignUpStep, PurgeExpiredSignUpCounts, CountSignUpGuests].map((type) =>
      signUpUseCaseProvider(type as SignUpUseCaseClass<unknown>),
    ),
    {
      provide: ENGAGEMENT_FACADE,
      inject: [
        ForgetAccount,
        RecentViewsOfCustomer,
        RecentViewsOfGuest,
        FollowedAmong,
        OwnFollowedAmong,
        FollowsOfAccount,
        FollowStore,
        CountShoppingFunnel,
        CountSearchShoppers,
        CountSignUpGuests,
      ],
      useFactory: (
        forgetAccount: ForgetAccount,
        recentViewsOfCustomer: RecentViewsOfCustomer,
        recentViewsOfGuest: RecentViewsOfGuest,
        followedAmong: FollowedAmong,
        ownFollowedAmong: OwnFollowedAmong,
        followsOfAccount: FollowsOfAccount,
        followStore: FollowStore,
        shoppingFunnel: CountShoppingFunnel,
        searchShoppers: CountSearchShoppers,
        signUpGuests: CountSignUpGuests,
      ) =>
        new EngagementFacadeImplementation({
          forgetAccount,
          recentViewsOfCustomer,
          recentViewsOfGuest,
          followedAmong,
          ownFollowedAmong,
          followsOfAccount,
          followStore,
          shoppingFunnel,
          searchShoppers,
          signUpGuests,
        }),
    },
    {
      provide: CUSTOMER_BEHAVIOUR_FACADE,
      inject: [AdminCustomerBehaviour, AdminCustomerCartAdditions],
      useFactory: (behaviour: AdminCustomerBehaviour, additions: AdminCustomerCartAdditions) =>
        new CustomerBehaviourFacadeImplementation(behaviour, additions),
    },
    // The popups list of the panel (popup upgrade PR 3.6) reads its views through storefront's port:
    // storefront cannot import engagement.
    {
      provide: POPUP_STATS_REGISTRATION,
      inject: [POPUP_STATS, ViewPopupStats],
      useFactory: (registry: PopupStatsRegistry, view: ViewPopupStats) => {
        registry.register(new StorefrontPopupStats(view));
        return true;
      },
    },
    registerPermissions('engagement', ENGAGEMENT_PERMISSIONS),
    registerJobsFrom('engagement', [PurgeExpiredEvents], (purge: PurgeExpiredEvents) => [
      purgeExpiredEventsJob(purge),
    ]),
    registerJobsFrom('engagement', [PurgeExpiredBlockCounts], (purge: PurgeExpiredBlockCounts) => [
      purgeExpiredBlockCountsJob(purge),
    ]),
    registerJobsFrom(
      'engagement',
      [PurgeExpiredShowcaseCounts],
      (purge: PurgeExpiredShowcaseCounts) => [purgeExpiredShowcaseCountsJob(purge)],
    ),
    registerJobsFrom(
      'engagement',
      [PurgeExpiredSliderCounts],
      (purge: PurgeExpiredSliderCounts) => [purgeExpiredSliderCountsJob(purge)],
    ),
    registerJobsFrom('engagement', [PurgeExpiredPopupCounts], (purge: PurgeExpiredPopupCounts) => [
      purgeExpiredPopupCountsJob(purge),
    ]),
    registerJobsFrom(
      'engagement',
      [PurgeExpiredSignUpCounts],
      (purge: PurgeExpiredSignUpCounts) => [purgeExpiredSignUpCountsJob(purge)],
    ),
  ],
  exports: [ENGAGEMENT_FACADE, CUSTOMER_BEHAVIOUR_FACADE],
})
export class EngagementModule {}
