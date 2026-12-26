import type { FactoryProvider } from '@nestjs/common';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  STRATEGY_REPOSITORY,
  type StrategyRepository,
} from '../application/ports/strategy.repository';
import { TAX_POLICY, type TaxPolicy } from '../application/ports/tax-policy';
import {
  SELLER_TAX_REGISTRATION,
  type SellerTaxRegistrationReader,
} from '../../sellers/contracts/seller-tax-registration.contract';
import {
  SELLER_REGISTRATIONS,
  type SellerRegistrations,
} from '../application/ports/seller-registrations';
import { ConfigTaxPolicy } from './config-tax-policy';
import { PrismaStrategyRepository } from './prisma-strategy.repository';
import { SellersRegistrations } from './sellers-registrations';

/** Binds the ports of tax. Only this layer may reach `PrismaService`. */
export const taxProviders: readonly FactoryProvider[] = [
  {
    provide: STRATEGY_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): StrategyRepository => new PrismaStrategyRepository(prisma),
  },
  {
    provide: TAX_POLICY,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): TaxPolicy => new ConfigTaxPolicy(markets),
  },
  {
    provide: SELLER_REGISTRATIONS,
    inject: [SELLER_TAX_REGISTRATION],
    useFactory: (sellers: SellerTaxRegistrationReader): SellerRegistrations =>
      new SellersRegistrations(sellers),
  },
];
