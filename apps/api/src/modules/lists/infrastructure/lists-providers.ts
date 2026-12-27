import type { FactoryProvider } from '@nestjs/common';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  COLUMN_PREFERENCE_STORE,
  SAVED_FILTER_STORE,
  SELLER_LIST_ERASER,
  type ColumnPreferenceStore,
  type SavedFilterStore,
  type SellerListEraser,
} from '../contracts';
import { PrismaColumnPreferenceStore } from './prisma-column-preference-store';
import { PrismaSavedFilterStore } from './prisma-saved-filter-store';
import { PrismaSellerListEraser } from './prisma-seller-list-eraser';

/** Binds the ports of lists. Only this layer may reach `PrismaService`. */
export const listsProviders: readonly FactoryProvider[] = [
  {
    provide: SAVED_FILTER_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SavedFilterStore => new PrismaSavedFilterStore(prisma),
  },
  {
    provide: COLUMN_PREFERENCE_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ColumnPreferenceStore =>
      new PrismaColumnPreferenceStore(prisma),
  },
  {
    provide: SELLER_LIST_ERASER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerListEraser => new PrismaSellerListEraser(prisma),
  },
];
