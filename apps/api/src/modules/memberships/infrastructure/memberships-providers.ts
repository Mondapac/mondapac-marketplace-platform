import type { FactoryProvider } from '@nestjs/common';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { SELLERS_FACADE, type SellersFacade } from '../../sellers';
import {
  MEMBERSHIPS_REPOSITORY,
  type MembershipsRepository,
} from '../application/ports/memberships.repository';
import { SELLER_DIRECTORY, type SellerDirectory } from '../application/ports/seller-directory';
import { PrismaMembershipsRepository } from './prisma-memberships.repository';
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
    provide: SELLER_DIRECTORY,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerDirectory => new SellersSellerDirectory(sellers),
  },
];
