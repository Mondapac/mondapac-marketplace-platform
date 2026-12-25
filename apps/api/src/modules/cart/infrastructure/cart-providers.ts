import type { FactoryProvider } from '@nestjs/common';
import type { AppConfig } from '../../../platform/config/app-config';
import { APP_CONFIG } from '../../../platform/config/config.module';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { CATALOG_FACADE, type CatalogFacade } from '../../catalog';
import { INVENTORY_FACADE, type InventoryFacade } from '../../inventory';
import { PRICING_FACADE, type PricingFacade } from '../../pricing';
import { SELLERS_FACADE, type SellersFacade } from '../../sellers';
import { PROMOTIONS_FACADE, type PromotionsFacade } from '../../promotions';
import { TAX_PREVIEW_FACADE, type TaxPreviewFacade } from '../../tax';
import { CART_POLICY, type CartPolicy } from '../application/ports/cart-policy';
import { CART_REPOSITORY, type CartRepository } from '../application/ports/cart.repository';
import { CART_DISCOUNT_SOURCE, type CartDiscountSource } from '../application/ports/cart-discount';
import { CART_TAX_SOURCE, type CartTaxSource } from '../application/ports/cart-tax';
import { GUEST_TOKENS, type GuestTokens } from '../application/ports/guest-tokens';
import { LINE_FACTS_SOURCE, type LineFactsSource } from '../application/ports/line-facts';
import { RATE_COUNTER_KEYS, type RateCounterKeys } from '../application/ports/rate-counter-keys';
import {
  SAVED_ITEM_REPOSITORY,
  type SavedItemRepository,
} from '../application/ports/saved-item.repository';
import {
  RATE_COUNTER_REPOSITORY,
  type RateCounterRepository,
} from '../application/ports/rate-counter.repository';
import { FacadeCartDiscount } from './facade-cart-discount';
import { ConfigCartPolicy } from './config-cart-policy';
import { CryptoGuestTokens } from './crypto-guest-tokens';
import { FacadeCartTax } from './facade-cart-tax';
import { FacadeLineFacts } from './facade-line-facts';
import { HmacRateCounterKeys, localCartSecret } from './hmac-rate-counter-keys';
import { PrismaCartRepository } from './prisma-cart.repository';
import {
  ABANDONED_CART_TOTALS,
  type AbandonedCartTotalsReader,
} from '../application/ports/abandoned-cart-totals';
import { PrismaAbandonedCartTotals } from './prisma-abandoned-cart-totals';
import { PrismaRateCounterRepository } from './prisma-rate-counter.repository';
import { PrismaSavedItemRepository } from './prisma-saved-item.repository';

const CART_SECRET = Symbol('CART_SECRET');

/** Binds the ports of the cart. Only this layer may reach `PrismaService` and the other modules' facades. */
export const cartProviders: readonly FactoryProvider[] = [
  {
    provide: ABANDONED_CART_TOTALS,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AbandonedCartTotalsReader =>
      new PrismaAbandonedCartTotals(prisma),
  },
  {
    provide: CART_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CartRepository => new PrismaCartRepository(prisma),
  },
  {
    provide: SAVED_ITEM_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SavedItemRepository =>
      new PrismaSavedItemRepository(prisma),
  },
  {
    provide: GUEST_TOKENS,
    useFactory: (): GuestTokens => new CryptoGuestTokens(),
  },
  {
    provide: CART_POLICY,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): CartPolicy => new ConfigCartPolicy(markets),
  },
  {
    provide: LINE_FACTS_SOURCE,
    inject: [CATALOG_FACADE, SELLERS_FACADE, PRICING_FACADE, INVENTORY_FACADE, MarketRegistry],
    useFactory: (
      catalog: CatalogFacade,
      sellers: SellersFacade,
      pricing: PricingFacade,
      inventory: InventoryFacade,
      markets: MarketRegistry,
    ): LineFactsSource => new FacadeLineFacts(catalog, sellers, pricing, inventory, markets),
  },
  {
    provide: CART_TAX_SOURCE,
    inject: [CATALOG_FACADE, TAX_PREVIEW_FACADE],
    useFactory: (catalog: CatalogFacade, tax: TaxPreviewFacade): CartTaxSource =>
      new FacadeCartTax(catalog, tax),
  },
  {
    provide: CART_DISCOUNT_SOURCE,
    inject: [PROMOTIONS_FACADE],
    useFactory: (promotions: PromotionsFacade): CartDiscountSource =>
      new FacadeCartDiscount(promotions),
  },
  {
    provide: RATE_COUNTER_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): RateCounterRepository =>
      new PrismaRateCounterRepository(prisma),
  },
  {
    // The local stand-in of the cart stack secret refuses production (K1).
    provide: CART_SECRET,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): Uint8Array => localCartSecret(config),
  },
  {
    provide: RATE_COUNTER_KEYS,
    inject: [CART_SECRET],
    useFactory: (secret: Uint8Array): RateCounterKeys => new HmacRateCounterKeys(secret),
  },
];
