import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { CountPriceHolds } from './application/use-cases/count-price-holds.use-case';
import {
  PRICING_WORK_QUEUE_COUNT_READER,
  type PricingWorkQueueCountReader,
} from './application/ports/work-queue-count.reader';
import { PricingWorkQueueFacadeImplementation } from './presentation/pricing-work-queue.facade';
import { PRICING_WORK_QUEUE_FACADE } from './contracts/pricing-work-queue.facade';
import type { UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import {
  registerPermissions,
  registerStepUpActions,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { CLOCK } from '../../platform/clock/clock.module';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../platform/list-export';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { CATALOG_FACADE, CatalogModule, type CatalogFacade } from '../catalog';
import {
  COMMISSION_PAYOUTS_FACADE,
  CommissionPayoutsModule,
  type CommissionPayoutsFacade,
} from '../commission-payouts';
import { TAX_FACADE, TaxModule, type TaxFacade } from '../tax';
import { ListsModule, registerLists } from '../lists';
import { SELLER_PURGE_MARK, SellersModule } from '../sellers';
import { SettingsModule } from '../settings';
import { FIRST_PRICE_REFERENCE } from './application/reference/variant-reference';
import { HELD_UNIT_LABELS, SELLER_STORE_NAMES } from './application/ports/held-labels';
import { OFFER_SELL_UNITS_SOURCE } from './application/ports/offer-sell-units';
import { PRICE_SERIES_REPOSITORY } from './application/ports/price-series.repository';
import { COST_SERIES_REPOSITORY } from './application/ports/cost-series.repository';
import { SetOfferCost } from './application/use-cases/set-cost.use-case';
import { ViewOfferCosts } from './application/use-cases/view-cost.use-case';
import { costProviders } from './infrastructure/cost/cost-providers';
import { SellerOfferCostsController } from './presentation/http/cost/seller-offer-costs.controller';
import { PRICING_POLICY_PROVIDER } from './application/ports/pricing-policy-provider';
import { RETIREMENT_TOMBSTONE_REPOSITORY } from './application/ports/retirement-tombstone.repository';
import { WRITE_RATE_COUNTER_REPOSITORY } from './application/ports/write-rate-counter.repository';
import { WRITE_REFUSAL_THROTTLE_REPOSITORY } from './application/ports/write-refusal-throttle.repository';
import { ApprovePriceHold } from './application/use-cases/approve-price-hold.use-case';
import type { AdminHoldListDependencies } from './application/admin-hold-list-flow';
import { HOLD_ROW_KEYS } from './application/admin-hold-list-flow';
import { PRICING_LISTS } from './application/saved-filters/list-definitions';
import { ExportPriceHolds } from './application/use-cases/export-price-holds.use-case';
import { ListPriceHolds } from './application/use-cases/list-price-holds.use-case';
import { PriceHoldDecideProbe } from './application/use-cases/price-hold-decide-probe.use-case';
import { QueryPriceHolds } from './application/use-cases/query-price-holds.use-case';
import { RejectPriceHold } from './application/use-cases/reject-price-hold.use-case';
import { RetireSeriesForRemovedOffer } from './application/use-cases/retire-series-for-removed-offer.use-case';
import { RetireSeriesForRemovedVariant } from './application/use-cases/retire-series-for-removed-variant.use-case';
import { ViewPriceHold } from './application/use-cases/view-price-hold.use-case';
import { DaysAtPriceSystemQuery } from './application/use-cases/days-at-price-system.use-case';
import { DaysAtPriceQuery } from './application/use-cases/days-at-price.use-case';
import { EffectivePricesSystemQuery } from './application/use-cases/effective-prices-system.use-case';
import { EffectivePricesQuery } from './application/use-cases/effective-prices.use-case';
import { PublishSpecialPriceBoundaries } from './application/use-cases/publish-special-price-boundaries.use-case';
import { PurgeWriteRefusalThrottles } from './application/use-cases/purge-write-refusal-throttles.use-case';
import { SetRegularPrice } from './application/use-cases/set-regular-price.use-case';
import { PreviewRegularPrices } from './application/use-cases/preview-regular-prices.use-case';
import { SellerRegularPricePreviewsController } from './presentation/seller-regular-price-previews.controller';
import { SetSpecialPrice } from './application/use-cases/set-special-price.use-case';
import { WithdrawSpecialPrice } from './application/use-cases/withdraw-special-price.use-case';
import { ViewTypicalPrices } from './application/use-cases/view-typical-prices.use-case';
import { ViewReceiveEstimates } from './application/use-cases/view-receive-estimates.use-case';
import { SELLER_DRAFTING_READER } from './application/ports/seller-drafting.reader';
import { OWN_COMMISSION_SOURCE } from './application/ports/own-commission';
import { FacadeOwnCommission } from './infrastructure/facade-own-commission';
import { SellerReceiveEstimatesController } from './presentation/seller-receive-estimates.controller';
import { SellerTypicalPricesController } from './presentation/seller-typical-prices.controller';
import { ViewOfferPrices } from './application/use-cases/view-offer-prices.use-case';
import { ViewOffersPrices } from './application/use-cases/view-offers-prices.use-case';
import { PRICING_PERMISSIONS } from './contracts/permissions';
import { PRICING_STEP_UP_ACTIONS } from './contracts/step-up';
import { SELLER_DRAFT_PRICES } from './application/ports/seller-draft-prices';
import { PurgeSellerPrices } from './application/use-cases/purge-seller-prices.use-case';
import { SellerDraftWorkQuery } from './application/use-cases/seller-draft-work.use-case';
import {
  PRICING_SELLER_DRAFTS_FACADE,
  type PricingSellerDraftsFacade,
} from './contracts/pricing-seller-drafts.facade';
import { sellerFilePurgedSubscriptions } from './presentation/subscribers/seller-file-purged.subscriptions';
import { PRICING_FACADE } from './contracts/pricing.facade';
import { PRICING_AUDIT_ACTIONS } from './domain/audit';
import { PRICING_EVENTS } from './domain/events';
import { PricingFacadeImplementation } from './presentation/pricing.facade';
import { AdminPriceHoldController } from './presentation/admin-price-hold.controller';
import { catalogRetirementSubscriptions } from './presentation/subscribers/catalog-retirement.subscriptions';
import {
  postReviewFlagSubscriptions,
  publishedOfferSubscriptions,
} from './presentation/subscribers/post-review-flag.subscriptions';
import { ReferOfferForPostReview } from './application/use-cases/refer-offer-for-post-review.use-case';
import { ReferPublishedOffer } from './application/use-cases/refer-published-offer.use-case';
import { SellerOfferPricesController } from './presentation/seller-offer-prices.controller';
import { SellerOffersPricesController } from './presentation/seller-offers-prices.controller';
import { SellerRegularPriceController } from './presentation/seller-regular-price.controller';
import { SellerSpecialPriceController } from './presentation/seller-special-price.controller';
import { pricingProviders } from './infrastructure/pricing-providers';
import { publishSpecialPriceBoundariesJob } from './presentation/jobs/publish-special-price-boundaries.job';
import { purgeWriteRefusalThrottlesJob } from './presentation/jobs/purge-write-refusal-throttles.job';
import { SPECIALS_IN_FORCE_READER } from './application/ports/specials-in-force.reader';
import { OffersOnSpecialQuery } from './application/use-cases/offers-on-special.use-case';
import { SpecialsInForceQuery } from './application/use-cases/specials-in-force.use-case';
import { SpecialsInForceSystemQuery } from './application/use-cases/specials-in-force-system.use-case';
import { PRICING_SPECIALS_FACADE } from './contracts/pricing-specials.facade';
import { PricingSpecialsFacadeImplementation } from './presentation/pricing-specials.facade';
import { PricingSellerAssistantFacadeImplementation } from './presentation/pricing-seller-assistant.facade';
import { PRICING_SELLER_ASSISTANT_FACADE } from './contracts/pricing-seller-assistant.facade';

/**
 * The Nest token of each dependency name the use cases of pricing share: a use case's dependency
 * object is built from these by {@link useCaseProvider}, so a name always means the same port.
 */
const PORT = {
  unitOfWork: UNIT_OF_WORK,
  purgeMark: SELLER_PURGE_MARK,
  series: PRICE_SERIES_REPOSITORY,
  costs: COST_SERIES_REPOSITORY,
  throttles: WRITE_REFUSAL_THROTTLE_REPOSITORY,
  counters: WRITE_RATE_COUNTER_REPOSITORY,
  tombstones: RETIREMENT_TOMBSTONE_REPOSITORY,
  offers: OFFER_SELL_UNITS_SOURCE,
  policies: PRICING_POLICY_PROVIDER,
  unitLabels: HELD_UNIT_LABELS,
  storeNames: SELLER_STORE_NAMES,
  audit: AUDIT_WRITER,
  outbox: OUTBOX_WRITER,
  clock: CLOCK,
  ids: ID_GENERATOR,
  specials: SPECIALS_IN_FORCE_READER,
  reference: FIRST_PRICE_REFERENCE,
  ownCommission: OWN_COMMISSION_SOURCE,
  drafting: SELLER_DRAFTING_READER,
  draftPrices: SELLER_DRAFT_PRICES,
  catalog: CATALOG_FACADE,
} as const satisfies Record<string, InjectionToken>;

type PortName = keyof typeof PORT;

/**
 * The provider of one use case: the gate and the named ports, in a dependency object. `ports`
 * names every key of the use case's own dependency type, each a key of {@link PORT}, and no
 * other: the type checker refuses a missing, unknown or misnamed dependency.
 */
function useCaseProvider<D, U>(
  type: new (gate: UseCaseGate, deps: D) => U,
  ports: { readonly [K in keyof D]-?: K extends PortName ? true : never },
): FactoryProvider<U> {
  const names = Object.keys(ports) as PortName[];
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...names.map((name) => PORT[name])],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(gate, Object.fromEntries(names.map((name, index) => [name, values[index]])) as D),
  };
}

type HoldListUseCaseClass<U> = new (gate: UseCaseGate, deps: AdminHoldListDependencies) => U;

/** The admin held-price list and its export (super list 19) share one dependency object. */
function holdListUseCaseProvider<U>(type: HoldListUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      PRICE_SERIES_REPOSITORY,
      HELD_UNIT_LABELS,
      SELLER_STORE_NAMES,
      PriceHoldDecideProbe,
      SHEET_WRITER,
      CLOCK,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: AdminHoldListDependencies['unitOfWork'],
      series: AdminHoldListDependencies['series'],
      unitLabels: AdminHoldListDependencies['unitLabels'],
      storeNames: AdminHoldListDependencies['storeNames'],
      decide: PriceHoldDecideProbe,
      sheetWriter: AdminHoldListDependencies['sheetWriter'],
      clock: AdminHoldListDependencies['clock'],
    ) => {
      const [decideKey] = HOLD_ROW_KEYS;
      return new type(gate, {
        unitOfWork,
        series,
        unitLabels,
        storeNames,
        probes: { [decideKey]: decide },
        sheetWriter,
        clock,
      });
    },
  };
}

/**
 * The pricing module (ADR-0024; docs/design/domain/pricing.md). Slice 5 adds the seller's special
 * price (`pricing.set-special-price`, `pricing.withdraw-special-price`) and the special stream in
 * the effective price and the review queue. Slice 1 so far: the pure domain
 * (part 1), its persistence ports (part 2), the Market policy (part 3a) and, in part 3b, the
 * application layer of the seller's regular-price write: the permission catalogue, the events,
 * the audited actions, `pricing.set-regular-price`, and the hourly purge of the refusal
 * counters. Slice 4 adds the admin price-hold review (queue, view, approve, reject; routes under
 * `pricing/admin/price-holds`) and the two retirement handlers on catalog's `offer-deleted` and
 * `variant-removed`. Until catalog slice 7, catalog's fail-closed `offerSellUnits` answers every Offer as absent, so every
 * write answers `pricing.offer-not-found`.
 */
@Module({
  imports: [
    CatalogModule,
    SellersModule,
    SettingsModule,
    ListsModule,
    CommissionPayoutsModule,
    TaxModule,
  ],
  controllers: [
    SellerRegularPriceController,
    SellerRegularPricePreviewsController,
    SellerSpecialPriceController,
    SellerOfferPricesController,
    SellerOffersPricesController,
    SellerOfferCostsController,
    SellerTypicalPricesController,
    SellerReceiveEstimatesController,
    AdminPriceHoldController,
  ],
  providers: [
    ...[CountPriceHolds].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, PRICING_WORK_QUEUE_COUNT_READER],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        counts: PricingWorkQueueCountReader,
      ) => new type(gate, { unitOfWork, counts }),
    })),
    {
      provide: PRICING_WORK_QUEUE_FACADE,
      inject: [CountPriceHolds],
      useFactory: (priceHolds: CountPriceHolds) =>
        new PricingWorkQueueFacadeImplementation(priceHolds),
    },
    PersistenceModule.outboxWriterFor('pricing'),
    PersistenceModule.auditWriterFor('pricing'),
    registerEvents('pricing', PRICING_EVENTS),
    registerAuditActions('pricing', PRICING_AUDIT_ACTIONS),
    // Pushes its catalogue into the permission registry (identity slice 8a-1, PF 6.1).
    registerPermissions('pricing', PRICING_PERMISSIONS),
    registerStepUpActions('pricing', PRICING_STEP_UP_ACTIONS),
    registerLists('pricing', PRICING_LISTS),
    ...pricingProviders,
    ...costProviders,
    useCaseProvider(ViewOfferCosts, {
      unitOfWork: true,
      costs: true,
      offers: true,
      policies: true,
    }),
    useCaseProvider(SetOfferCost, {
      unitOfWork: true,
      costs: true,
      throttles: true,
      counters: true,
      offers: true,
      policies: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(SetRegularPrice, {
      unitOfWork: true,
      series: true,
      throttles: true,
      counters: true,
      offers: true,
      drafting: true,
      policies: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
      reference: true,
    }),
    useCaseProvider(PreviewRegularPrices, {
      unitOfWork: true,
      series: true,
      counters: true,
      offers: true,
      policies: true,
      clock: true,
      ids: true,
      reference: true,
    }),
    useCaseProvider(SetSpecialPrice, {
      unitOfWork: true,
      series: true,
      throttles: true,
      counters: true,
      offers: true,
      policies: true,
      audit: true,
      outbox: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(WithdrawSpecialPrice, {
      unitOfWork: true,
      series: true,
      throttles: true,
      counters: true,
      offers: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(ViewOfferPrices, {
      unitOfWork: true,
      series: true,
      offers: true,
      drafting: true,
      policies: true,
      clock: true,
    }),
    useCaseProvider(ViewOffersPrices, {
      unitOfWork: true,
      series: true,
      offers: true,
      policies: true,
      clock: true,
    }),
    useCaseProvider(ViewTypicalPrices, {
      unitOfWork: true,
      counters: true,
      offers: true,
      clock: true,
      reference: true,
    }),
    {
      provide: OWN_COMMISSION_SOURCE,
      inject: [COMMISSION_PAYOUTS_FACADE, CATALOG_FACADE, TAX_FACADE],
      useFactory: (payouts: CommissionPayoutsFacade, catalog: CatalogFacade, tax: TaxFacade) =>
        new FacadeOwnCommission(payouts, catalog, tax),
    },
    useCaseProvider(ViewReceiveEstimates, { offers: true, policies: true, ownCommission: true }),
    useCaseProvider(EffectivePricesQuery, { unitOfWork: true, series: true, clock: true }),
    useCaseProvider(EffectivePricesSystemQuery, { unitOfWork: true, series: true, clock: true }),
    useCaseProvider(DaysAtPriceQuery, { unitOfWork: true, series: true, clock: true }),
    useCaseProvider(DaysAtPriceSystemQuery, { unitOfWork: true, series: true, clock: true }),
    useCaseProvider(SpecialsInForceQuery, {
      unitOfWork: true,
      specials: true,
      series: true,
      clock: true,
    }),
    useCaseProvider(SpecialsInForceSystemQuery, {
      unitOfWork: true,
      specials: true,
      series: true,
      clock: true,
    }),
    useCaseProvider(OffersOnSpecialQuery, { unitOfWork: true, specials: true, clock: true }),
    {
      provide: PRICING_SPECIALS_FACADE,
      inject: [SpecialsInForceQuery, SpecialsInForceSystemQuery, OffersOnSpecialQuery],
      useFactory: (
        specials: SpecialsInForceQuery,
        specialsSystem: SpecialsInForceSystemQuery,
        onSpecial: OffersOnSpecialQuery,
      ) => new PricingSpecialsFacadeImplementation(specials, specialsSystem, onSpecial),
    },
    {
      provide: PRICING_SELLER_ASSISTANT_FACADE,
      inject: [ViewOffersPrices],
      useFactory: (view: ViewOffersPrices) => new PricingSellerAssistantFacadeImplementation(view),
    },
    {
      provide: PRICING_FACADE,
      inject: [
        EffectivePricesQuery,
        EffectivePricesSystemQuery,
        DaysAtPriceQuery,
        DaysAtPriceSystemQuery,
      ],
      useFactory: (
        effectivePrices: EffectivePricesQuery,
        effectivePricesSystem: EffectivePricesSystemQuery,
        daysAtPrice: DaysAtPriceQuery,
        daysAtPriceSystem: DaysAtPriceSystemQuery,
      ) =>
        new PricingFacadeImplementation({
          effectivePrices,
          effectivePricesSystem,
          daysAtPrice,
          daysAtPriceSystem,
        }),
    },
    useCaseProvider(ListPriceHolds, {
      unitOfWork: true,
      series: true,
      unitLabels: true,
      storeNames: true,
    }),
    { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
    {
      provide: PriceHoldDecideProbe,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new PriceHoldDecideProbe(gate),
    },
    holdListUseCaseProvider(QueryPriceHolds),
    holdListUseCaseProvider(ExportPriceHolds),
    useCaseProvider(ViewPriceHold, {
      unitOfWork: true,
      series: true,
      unitLabels: true,
      storeNames: true,
    }),
    useCaseProvider(ApprovePriceHold, {
      unitOfWork: true,
      series: true,
      audit: true,
      outbox: true,
      clock: true,
      policies: true,
    }),
    useCaseProvider(RejectPriceHold, {
      unitOfWork: true,
      series: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(RetireSeriesForRemovedOffer, {
      unitOfWork: true,
      series: true,
      tombstones: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(RetireSeriesForRemovedVariant, {
      unitOfWork: true,
      series: true,
      tombstones: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    // Seller sign-up PR 0.6b: what the purge of abandoned applications asks and deletes.
    useCaseProvider(SellerDraftWorkQuery, { unitOfWork: true, draftPrices: true }),
    {
      provide: PRICING_SELLER_DRAFTS_FACADE,
      inject: [SellerDraftWorkQuery],
      useFactory: (work: SellerDraftWorkQuery): PricingSellerDraftsFacade => ({
        sellerDraftWork: (context, sellerIds) => work.execute(context, { sellerIds }),
      }),
    },
    useCaseProvider(PurgeSellerPrices, {
      unitOfWork: true,
      purgeMark: true,
      draftPrices: true,
      clock: true,
    }),
    registerSubscriptionsFrom('pricing', [PurgeSellerPrices], (purge: PurgeSellerPrices) =>
      sellerFilePurgedSubscriptions(purge),
    ),
    useCaseProvider(ReferOfferForPostReview, { catalog: true }),
    useCaseProvider(ReferPublishedOffer, { unitOfWork: true, reference: true, catalog: true }),
    registerSubscriptionsFrom('pricing', [ReferPublishedOffer], (refer: ReferPublishedOffer) =>
      publishedOfferSubscriptions(refer),
    ),
    registerSubscriptionsFrom(
      'pricing',
      [RetireSeriesForRemovedOffer, RetireSeriesForRemovedVariant, ReferOfferForPostReview],
      (
        offer: RetireSeriesForRemovedOffer,
        variant: RetireSeriesForRemovedVariant,
        refer: ReferOfferForPostReview,
      ) => [
        ...catalogRetirementSubscriptions(offer, variant),
        ...postReviewFlagSubscriptions(refer),
      ],
    ),
    useCaseProvider(PurgeWriteRefusalThrottles, {
      unitOfWork: true,
      throttles: true,
      counters: true,
      clock: true,
    }),
    useCaseProvider(PublishSpecialPriceBoundaries, {
      unitOfWork: true,
      series: true,
      outbox: true,
      clock: true,
    }),
    registerJobsFrom(
      'pricing',
      [PurgeWriteRefusalThrottles, PublishSpecialPriceBoundaries],
      (purge: PurgeWriteRefusalThrottles, boundaries: PublishSpecialPriceBoundaries) => [
        purgeWriteRefusalThrottlesJob(purge),
        publishSpecialPriceBoundariesJob(boundaries),
      ],
    ),
  ],
  exports: [
    PRICING_WORK_QUEUE_FACADE,
    PRICING_FACADE,
    PRICING_SPECIALS_FACADE,
    PRICING_SELLER_ASSISTANT_FACADE,
    PRICING_SELLER_DRAFTS_FACADE,
  ],
})
export class PricingModule {}
