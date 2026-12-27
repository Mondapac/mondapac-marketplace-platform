import type { FactoryProvider } from '@nestjs/common';
import type { IdGenerator } from '@mondapac/shared-kernel';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../../platform/list-export';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { SELLERS_FACADE, type SellersFacade } from '../../sellers';
import { CountedPurchaseFacts } from '../application/counting/counted-purchase-facts';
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
  BUYER_DIRECTORY,
  STORE_SEARCH,
  type StoreSearch,
} from '../application/ports/member-directory';
import { MEMBER_LIST_READER, type MemberListReader } from '../application/ports/member-list.reader';
import {
  MEMBER_MOVES_REPOSITORY,
  type MemberMovesRepository,
} from '../application/ports/member-moves.repository';
import {
  MEMBERSHIPS_REPOSITORY,
  type MembershipsRepository,
} from '../application/ports/memberships.repository';
import { MARKET_FACTS, type MarketFacts } from '../application/ports/market-facts';
import {
  PLAN_BUILDER_REPOSITORY,
  type PlanBuilderRepository,
} from '../application/ports/plan-builder.repository';
import {
  PLAN_SCHEDULES_REPOSITORY,
  type PlanSchedulesRepository,
} from '../application/ports/plan-schedules.repository';
import { NOTICE_PERIOD, type NoticePeriod } from '../application/ports/notice-period';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
import { FacadeNoticePeriod } from './facade-notice-period';
import { PURCHASE_FACTS, type PurchaseFacts } from '../application/ports/purchase-facts';
import { SELLER_DIRECTORY, type SellerDirectory } from '../application/ports/seller-directory';
import {
  ADVISER_TOPICS_FACADE,
  type AdviserTopicsFacade,
} from '../../tax/contracts/adviser-topics.contract';
import { ConfigMarketFacts } from './config-market-facts';
import { LateBoundBuyerDirectory } from './late-bound-buyer-directory';
import { PrismaMemberListReader } from './prisma-member-list.reader';
import { PrismaMemberMovesRepository } from './prisma-member-moves.repository';
import { SellersStoreSearch } from './sellers-store-search';
import { PrismaMembersRepository } from './prisma-members.repository';
import { LateBoundCountingPeers } from './counting/late-bound-counting-peers';
import { PrismaCountedOrdersRepository } from './counting/prisma-counted-orders.repository';
import { PrismaMembershipsRepository } from './prisma-memberships.repository';
import { PrismaPlanBuilderRepository } from './prisma-plan-builder.repository';
import { PrismaPlanSchedulesRepository } from './prisma-plan-schedules.repository';
import { SellersSellerDirectory } from './sellers-seller-directory';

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
    provide: NOTICE_PERIOD,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): NoticePeriod => new FacadeNoticePeriod(settings),
  },
  {
    provide: PLAN_SCHEDULES_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PlanSchedulesRepository =>
      new PrismaPlanSchedulesRepository(prisma),
  },
  {
    provide: MEMBERS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MembersRepository => new PrismaMembersRepository(prisma),
  },
  {
    provide: PURCHASE_FACTS,
    inject: [UNIT_OF_WORK, COUNTED_ORDERS_REPOSITORY, MARKET_FACTS],
    useFactory: (
      unitOfWork: UnitOfWork,
      counted: CountedOrdersRepository,
      markets: MarketFacts,
    ): PurchaseFacts => new CountedPurchaseFacts({ unitOfWork, counted }, markets),
  },
  {
    provide: MARKET_FACTS,
    inject: [MarketRegistry, ADVISER_TOPICS_FACADE],
    useFactory: (markets: MarketRegistry, tax: AdviserTopicsFacade): MarketFacts =>
      new ConfigMarketFacts(markets, tax),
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
  {
    provide: MEMBER_LIST_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MemberListReader => new PrismaMemberListReader(prisma),
  },
  {
    provide: MEMBER_MOVES_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MemberMovesRepository =>
      new PrismaMemberMovesRepository(prisma),
  },
  {
    provide: STORE_SEARCH,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): StoreSearch => new SellersStoreSearch(sellers),
  },
  { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
  // Both refuse until `MembershipsOrderEventsModule` binds ordering and identity at start.
  { provide: BUYER_DIRECTORY, useFactory: () => new LateBoundBuyerDirectory() },
  { provide: COUNTING_PEERS, useFactory: () => new LateBoundCountingPeers() },
];
