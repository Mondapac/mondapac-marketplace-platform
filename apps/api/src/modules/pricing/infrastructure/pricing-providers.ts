import type { FactoryProvider } from '@nestjs/common';
import { PrismaPricingWorkQueueCountReader } from './prisma-work-queue-count.reader';
import {
  PRICING_WORK_QUEUE_COUNT_READER,
  type PricingWorkQueueCountReader,
} from '../application/ports/work-queue-count.reader';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { CATALOG_FACADE, type CatalogFacade } from '../../catalog';
import { SELLERS_FACADE, type SellersFacade } from '../../sellers';
import {
  HELD_UNIT_LABELS,
  SELLER_STORE_NAMES,
  type HeldUnitLabels,
  type SellerStoreNames,
} from '../application/ports/held-labels';
import { CatalogHeldUnitLabels } from './catalog-held-unit-labels';
import { SellersStoreNames } from './sellers-store-names';
import { SellersSellerDraftingReader } from './sellers-seller-drafting.reader';
import {
  SELLER_DRAFTING_READER,
  type SellerDraftingReader,
} from '../application/ports/seller-drafting.reader';
import {
  OFFER_SELL_UNITS_SOURCE,
  type OfferSellUnitsSource,
} from '../application/ports/offer-sell-units';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  PRICE_SERIES_REPOSITORY,
  type PriceSeriesRepository,
} from '../application/ports/price-series.repository';
import {
  RETIREMENT_TOMBSTONE_REPOSITORY,
  type RetirementTombstoneRepository,
} from '../application/ports/retirement-tombstone.repository';
import {
  WRITE_RATE_COUNTER_REPOSITORY,
  type WriteRateCounterRepository,
} from '../application/ports/write-rate-counter.repository';
import {
  WRITE_REFUSAL_THROTTLE_REPOSITORY,
  type WriteRefusalThrottleRepository,
} from '../application/ports/write-refusal-throttle.repository';
import {
  PRICING_POLICY_PROVIDER,
  type PricingPolicyProvider,
} from '../application/ports/pricing-policy-provider';
import { CatalogOfferSellUnits } from './catalog-offer-sell-units';
import { ConfigPricingPolicyProvider } from './config-pricing-policy-provider';
import { PrismaPriceSeriesRepository } from './prisma-price-series.repository';
import { PrismaRetirementTombstoneRepository } from './prisma-retirement-tombstone.repository';
import {
  SELLER_DRAFT_PRICES,
  type SellerDraftPrices,
} from '../application/ports/seller-draft-prices';
import { PrismaSellerCostPresence } from './cost/prisma-seller-cost-presence';
import { PrismaSellerDraftPrices } from './prisma-seller-draft-prices';
import { PrismaWriteRateCounterRepository } from './prisma-write-rate-counter.repository';
import { PrismaWriteRefusalThrottleRepository } from './prisma-write-refusal-throttle.repository';
import {
  SPECIALS_IN_FORCE_READER,
  type SpecialsInForceReader,
} from '../application/ports/specials-in-force.reader';
import { PrismaSpecialsInForceReader } from './prisma-specials-in-force.reader';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
import {
  FIRST_PRICE_REFERENCE,
  type FirstPriceReferencePorts,
} from '../application/reference/variant-reference';
import { PrismaFirstPriceChecks } from './prisma-first-price-checks';
import { FacadeReferenceSettings, SellersReferenceBusinesses } from './facade-reference-sources';

/**
 * Binds the ports of slice 1: persistence (part 2; in `infrastructure/` because only this layer
 * may reach `PrismaService`, dependency-cruiser `persistence-internals-are-private`), the Market
 * policy (part 3a) and catalog's `offerSellUnits` behind pricing's own port (part 3b; catalog's
 * production binding is its fail-closed placeholder until catalog slice 7, ADR-0031 decision 6).
 */
export const pricingProviders: readonly FactoryProvider[] = [
  {
    provide: PRICING_WORK_QUEUE_COUNT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PricingWorkQueueCountReader =>
      new PrismaPricingWorkQueueCountReader(prisma),
  },
  {
    provide: SPECIALS_IN_FORCE_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SpecialsInForceReader =>
      new PrismaSpecialsInForceReader(prisma),
  },
  {
    provide: PRICE_SERIES_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PriceSeriesRepository =>
      new PrismaPriceSeriesRepository(prisma),
  },
  {
    provide: SELLER_DRAFT_PRICES,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerDraftPrices =>
      new PrismaSellerDraftPrices(prisma, new PrismaSellerCostPresence(prisma)),
  },
  {
    provide: RETIREMENT_TOMBSTONE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): RetirementTombstoneRepository =>
      new PrismaRetirementTombstoneRepository(prisma),
  },
  {
    provide: WRITE_REFUSAL_THROTTLE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): WriteRefusalThrottleRepository =>
      new PrismaWriteRefusalThrottleRepository(prisma),
  },
  {
    provide: WRITE_RATE_COUNTER_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): WriteRateCounterRepository =>
      new PrismaWriteRateCounterRepository(prisma),
  },
  {
    provide: OFFER_SELL_UNITS_SOURCE,
    inject: [CATALOG_FACADE],
    useFactory: (catalog: CatalogFacade): OfferSellUnitsSource =>
      new CatalogOfferSellUnits(catalog),
  },
  {
    provide: HELD_UNIT_LABELS,
    inject: [CATALOG_FACADE, MarketRegistry],
    useFactory: (catalog: CatalogFacade, markets: MarketRegistry): HeldUnitLabels =>
      new CatalogHeldUnitLabels(catalog, markets),
  },
  {
    provide: SELLER_STORE_NAMES,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerStoreNames => new SellersStoreNames(sellers),
  },
  {
    provide: SELLER_DRAFTING_READER,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerDraftingReader =>
      new SellersSellerDraftingReader(sellers),
  },
  {
    // R4 of the risk-based Offer approval (ADR-0051): pricing's own prices and checks, sellers'
    // eligibility as "one business", and the Market's settings.
    provide: FIRST_PRICE_REFERENCE,
    inject: [PrismaService, SELLERS_FACADE, SETTINGS_FACADE],
    useFactory: (
      prisma: PrismaService,
      sellers: SellersFacade,
      settings: SettingsFacade,
    ): FirstPriceReferencePorts => {
      const store = new PrismaFirstPriceChecks(prisma);
      return {
        prices: store,
        checks: store,
        businesses: new SellersReferenceBusinesses(sellers),
        settings: new FacadeReferenceSettings(settings),
      };
    },
  },
  {
    provide: PRICING_POLICY_PROVIDER,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): PricingPolicyProvider =>
      new ConfigPricingPolicyProvider(markets),
  },
];
