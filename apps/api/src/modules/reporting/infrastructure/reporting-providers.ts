import type { FactoryProvider } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { CLOCK } from '../../../platform/clock/clock.module';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { ADMIN_KPI_READER, type AdminKpiReader } from '../application/ports/admin-kpi-reader';
import { FactRecorder } from '../application/fact-recorder';
import {
  BACKFILL_PROGRESS_STORE,
  type BackfillProgressStore,
} from '../application/ports/backfill-progress-store';
import { FACT_STORE, type FactStore } from '../application/ports/fact-store';
import {
  MARKET_REGIONS,
  MARKET_ZONE,
  type MarketRegions,
  type MarketZone,
} from '../application/ports/market-zone';
import { ROLLUP_STORE, type RollupStore } from '../application/ports/rollup-store';
import { PrismaBackfillProgressStore } from './prisma-backfill-progress-store';
import { PrismaAdminKpiReader } from './prisma-admin-kpi-reader';
import { TODAY_READER, type TodayReader } from '../application/ports/today-reader';
import { PrismaTodayReader } from './prisma-today-reader';
import { SELLER_TAX_READER, type SellerTaxReader } from '../application/ports/seller-tax-reader';
import { PrismaSellerTaxReader } from './prisma-seller-tax-reader';
import { OWN_TAX_READER, type OwnTaxReader } from '../application/ports/own-tax-reader';
import { PrismaOwnTaxReader } from './prisma-own-tax-reader';
import { PrismaFactStore } from './prisma-fact-store';
import { SELLER_KPI_READER, type SellerKpiReader } from '../application/ports/seller-kpi-reader';
import { PrismaSellerKpiReader } from './prisma-seller-kpi-reader';
import { PrismaRollupStore } from './prisma-rollup-store';
import { SELLER_GOAL_STORE, type SellerGoalStore } from '../application/ports/seller-goal-store';
import { PrismaSellerGoalStore } from './prisma-seller-goal-store';
import { RegistryMarketZone } from './registry-market-zone';
import { LedgerRecorder } from '../application/ledger-recorder';
import { LEDGER_FACT_STORE, type LedgerFactStore } from '../application/ports/ledger-fact-store';
import { LEDGER_KPI_READER, type LedgerKpiReader } from '../application/ports/ledger-kpi-reader';
import {
  NET_REVENUE_KPI_READER,
  type NetRevenueKpiReader,
} from '../application/ports/net-revenue-kpi-reader';
import { DeliveryCostRecorder } from '../application/delivery-cost-recorder';
import {
  OrderNetRevenueRecorder,
  PlatformCreditRecorder,
} from '../application/order-net-revenue-recorder';
import {
  ORDER_NET_REVENUE_STORE,
  PLATFORM_CREDIT_STORE,
  type OrderNetRevenueStore,
  type PlatformCreditStore,
} from '../application/ports/order-net-revenue-store';
import {
  PrismaOrderNetRevenueStore,
  PrismaPlatformCreditStore,
} from './prisma-order-net-revenue-store';
import {
  COURIER_INVOICE_STORE,
  type CourierInvoiceStore,
} from '../application/ports/courier-invoice-store';
import {
  DISCOUNT_USE_STORE,
  MARKETING_READER,
  type DiscountUseStore,
  type MarketingReader,
} from '../application/ports/discount-use-store';
import { PrismaDiscountUseStore } from './prisma-discount-use-store';
import { PrismaCampaignReportReader } from './prisma-campaign-report-reader';
import { PrismaMarketingReader } from './prisma-marketing-reader';
import {
  CAMPAIGN_REPORT_READER,
  type CampaignReportReader,
} from '../application/ports/campaign-report-reader';
import {
  DELIVERY_COST_STORE,
  type DeliveryCostStore,
} from '../application/ports/delivery-cost-store';
import {
  DELIVERY_REPORT_READER,
  type DeliveryReportReader,
} from '../application/ports/delivery-report-reader';
import {
  DELIVERY_LIST_READER,
  type DeliveryListReader,
} from '../application/ports/delivery-list-reader';
import { PrismaDeliveryListReader } from './prisma-delivery-list-reader';
import { PrismaDeliveryReportReader } from './prisma-delivery-report-reader';
import { PrismaCourierInvoiceStore } from './prisma-courier-invoice-store';
import { PrismaDeliveryCostStore } from './prisma-delivery-cost-store';
import { PrismaLedgerFactStore } from './prisma-ledger-fact-store';
import { PrismaLedgerKpiReader } from './prisma-ledger-kpi-reader';
import { PrismaNetRevenueKpiReader } from './prisma-net-revenue-kpi-reader';
import { ENGAGEMENT_STORE, type EngagementStore } from '../application/ports/engagement-store';
import { PrismaEngagementStore } from './prisma-engagement-store';
import {
  GUEST_SIGN_UP_STORE,
  type GuestSignUpStore,
} from '../application/ports/guest-sign-up-store';
import {
  SELLER_SIGN_UP_STORE,
  type SellerSignUpStore,
} from '../application/ports/seller-sign-up-store';
import { PrismaSellerSignUpStore } from './prisma-seller-sign-up-store';
import { PrismaGuestSignUpStore } from './prisma-guest-sign-up-store';
import { SEARCH_STORE, type SearchStore } from '../application/ports/search-store';
import { PrismaSearchStore } from './prisma-search-store';
import {
  ABANDONED_CARTS_STORE,
  type AbandonedCartsStore,
} from '../application/ports/abandoned-carts-store';
import { PrismaAbandonedCartsStore } from './prisma-abandoned-carts-store';

/** Binds the ports of reporting. Only this layer may reach `PrismaService`. */
export const reportingProviders: readonly FactoryProvider[] = [
  {
    provide: FACT_STORE,
    inject: [PrismaService, CLOCK],
    useFactory: (prisma: PrismaService, clock: Clock): FactStore =>
      new PrismaFactStore(prisma, () => clock.now()),
  },
  {
    provide: ROLLUP_STORE,
    inject: [PrismaService, CLOCK],
    useFactory: (prisma: PrismaService, clock: Clock): RollupStore =>
      new PrismaRollupStore(prisma, () => clock.now()),
  },
  {
    provide: COURIER_INVOICE_STORE,
    inject: [PrismaService, CLOCK],
    useFactory: (prisma: PrismaService, clock: Clock): CourierInvoiceStore =>
      new PrismaCourierInvoiceStore(prisma, () => clock.now()),
  },
  {
    provide: DISCOUNT_USE_STORE,
    inject: [PrismaService, CLOCK],
    useFactory: (prisma: PrismaService, clock: Clock): DiscountUseStore =>
      new PrismaDiscountUseStore(prisma, () => clock.now()),
  },
  {
    provide: MARKETING_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MarketingReader => new PrismaMarketingReader(prisma),
  },
  {
    provide: CAMPAIGN_REPORT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CampaignReportReader =>
      new PrismaCampaignReportReader(prisma),
  },
  {
    provide: DELIVERY_COST_STORE,
    inject: [PrismaService, CLOCK],
    useFactory: (prisma: PrismaService, clock: Clock): DeliveryCostStore =>
      new PrismaDeliveryCostStore(prisma, () => clock.now()),
  },
  {
    provide: DELIVERY_REPORT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): DeliveryReportReader =>
      new PrismaDeliveryReportReader(prisma),
  },
  {
    provide: DELIVERY_LIST_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): DeliveryListReader => new PrismaDeliveryListReader(prisma),
  },
  {
    provide: DeliveryCostRecorder,
    inject: [DELIVERY_COST_STORE, MARKET_ZONE, OrderNetRevenueRecorder],
    useFactory: (store: DeliveryCostStore, zone: MarketZone, orders: OrderNetRevenueRecorder) =>
      new DeliveryCostRecorder({ store, zone, orders }),
  },
  {
    provide: ORDER_NET_REVENUE_STORE,
    inject: [PrismaService, CLOCK],
    useFactory: (prisma: PrismaService, clock: Clock): OrderNetRevenueStore =>
      new PrismaOrderNetRevenueStore(prisma, () => clock.now()),
  },
  {
    provide: OrderNetRevenueRecorder,
    inject: [ORDER_NET_REVENUE_STORE, MARKET_ZONE],
    useFactory: (store: OrderNetRevenueStore, zone: MarketZone) =>
      new OrderNetRevenueRecorder({ store, zone }),
  },
  {
    provide: PLATFORM_CREDIT_STORE,
    inject: [PrismaService, CLOCK],
    useFactory: (prisma: PrismaService, clock: Clock): PlatformCreditStore =>
      new PrismaPlatformCreditStore(prisma, () => clock.now()),
  },
  {
    provide: PlatformCreditRecorder,
    inject: [PLATFORM_CREDIT_STORE, MARKET_ZONE],
    useFactory: (store: PlatformCreditStore, zone: MarketZone) =>
      new PlatformCreditRecorder({ store, zone }),
  },
  {
    provide: ADMIN_KPI_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdminKpiReader => new PrismaAdminKpiReader(prisma),
  },
  {
    provide: TODAY_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): TodayReader => new PrismaTodayReader(prisma),
  },
  {
    provide: BACKFILL_PROGRESS_STORE,
    inject: [PrismaService, CLOCK],
    useFactory: (prisma: PrismaService, clock: Clock): BackfillProgressStore =>
      new PrismaBackfillProgressStore(prisma, () => clock.now()),
  },
  {
    provide: SELLER_KPI_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerKpiReader => new PrismaSellerKpiReader(prisma),
  },
  {
    provide: SELLER_GOAL_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerGoalStore => new PrismaSellerGoalStore(prisma),
  },
  {
    provide: MARKET_ZONE,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): MarketZone => new RegistryMarketZone(markets),
  },
  {
    provide: MARKET_REGIONS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): MarketRegions => new RegistryMarketZone(markets),
  },
  {
    provide: FactRecorder,
    inject: [FACT_STORE, ROLLUP_STORE, MARKET_ZONE],
    useFactory: (facts: FactStore, rollups: RollupStore, zone: MarketZone): FactRecorder =>
      new FactRecorder({ facts, rollups, zone }),
  },
  {
    provide: SELLER_TAX_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerTaxReader => new PrismaSellerTaxReader(prisma),
  },
  {
    provide: OWN_TAX_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OwnTaxReader => new PrismaOwnTaxReader(prisma),
  },
  {
    provide: LEDGER_FACT_STORE,
    inject: [PrismaService, CLOCK],
    useFactory: (prisma: PrismaService, clock: Clock): LedgerFactStore =>
      new PrismaLedgerFactStore(prisma, () => clock.now()),
  },
  {
    provide: LEDGER_KPI_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): LedgerKpiReader => new PrismaLedgerKpiReader(prisma),
  },
  {
    provide: NET_REVENUE_KPI_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): NetRevenueKpiReader =>
      new PrismaNetRevenueKpiReader(prisma),
  },
  {
    provide: LedgerRecorder,
    inject: [LEDGER_FACT_STORE, MARKET_ZONE, OrderNetRevenueRecorder],
    useFactory: (
      store: LedgerFactStore,
      zone: MarketZone,
      orders: OrderNetRevenueRecorder,
    ): LedgerRecorder => new LedgerRecorder({ store, zone, orders }),
  },
  {
    provide: ENGAGEMENT_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): EngagementStore => new PrismaEngagementStore(prisma),
  },
  {
    provide: SELLER_SIGN_UP_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerSignUpStore => new PrismaSellerSignUpStore(prisma),
  },
  {
    provide: GUEST_SIGN_UP_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): GuestSignUpStore => new PrismaGuestSignUpStore(prisma),
  },
  {
    provide: SEARCH_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SearchStore => new PrismaSearchStore(prisma),
  },
  {
    provide: ABANDONED_CARTS_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AbandonedCartsStore =>
      new PrismaAbandonedCartsStore(prisma),
  },
];
