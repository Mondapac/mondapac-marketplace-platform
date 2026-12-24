import type { FactoryProvider } from '@nestjs/common';
import type { IdGenerator } from '@mondapac/shared-kernel';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { SELLERS_FACADE, type SellersFacade } from '../../sellers';
import {
  MEMBERS_REPOSITORY,
  type MembersRepository,
} from '../application/ports/members.repository';
import {
  COUNTED_ORDERS_REPOSITORY,
  type CountedOrdersRepository,
} from '../application/ports/counted-orders.repository';
import { COUNTING_PEERS } from '../application/ports/delivered-purchases';
import {
  MEMBERSHIPS_REPOSITORY,
  type MembershipsRepository,
} from '../application/ports/memberships.repository';
import { MARKET_FACTS, type MarketFacts } from '../application/ports/market-facts';
import {
  PLAN_BUILDER_REPOSITORY,
  type PlanBuilderRepository,
} from '../application/ports/plan-builder.repository';
import { PURCHASE_FACTS, type PurchaseFacts } from '../application/ports/purchase-facts';
import { SELLER_DIRECTORY, type SellerDirectory } from '../application/ports/seller-directory';
import { ConfigMarketFacts } from './config-market-facts';
import { PrismaMembersRepository } from './prisma-members.repository';
import { LateBoundCountingPeers } from './counting/late-bound-counting-peers';
import { PrismaCountedOrdersRepository } from './counting/prisma-counted-orders.repository';
import { PrismaMembershipsRepository } from './prisma-memberships.repository';
import { PrismaPlanBuilderRepository } from './prisma-plan-builder.repository';
import { SellersSellerDirectory } from './sellers-seller-directory';
import { UnavailablePurchaseFacts } from './unavailable-purchase-facts';

/** Binds the ports of memberships. Only this layer may reach `PrismaService` and sellers. */
export const membershipsProviders: readonly FactoryProvider[] = [
  {
    provide: MEMBERSHIPS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MembershipsRepository =>
      new PrismaMembershipsRepository(prisma),
  },
  {
    provide: PLAN_BUILDER_REPOSITORY,
    inject: [PrismaService, ID_GENERATOR],
    useFactory: (prisma: PrismaService, ids: IdGenerator): PlanBuilderRepository =>
      new PrismaPlanBuilderRepository(prisma, ids),
  },
  {
    provide: MEMBERS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MembersRepository => new PrismaMembersRepository(prisma),
  },
  {
    provide: PURCHASE_FACTS,
    useFactory: (): PurchaseFacts => new UnavailablePurchaseFacts(),
  },
  {
    provide: MARKET_FACTS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): MarketFacts => new ConfigMarketFacts(markets),
  },
  {
    provide: SELLER_DIRECTORY,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerDirectory => new SellersSellerDirectory(sellers),
  },
  {
    provide: COUNTED_ORDERS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CountedOrdersRepository =>
      new PrismaCountedOrdersRepository(prisma),
  },
  // Refuses until `MembershipsOrderEventsModule` binds ordering and identity at start.
  { provide: COUNTING_PEERS, useFactory: () => new LateBoundCountingPeers() },
];
