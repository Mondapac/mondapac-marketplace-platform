import { ok, type Id } from '@mondapac/shared-kernel';
import {
  LIST_PHOTO_PREPARER,
  LIST_PHOTO_RUNTIME,
  type ListPhotoRuntime,
} from '../application/ports/list-photo';
import { SharpListPhotoPreparer } from './sharp-list-photo-preparer';
import type { FactoryProvider } from '@nestjs/common';
import { CART_ASSISTANT_FACADE, type CartAssistantFacade } from '../../cart';
import {
  CATALOG_ASSISTANT_FACADE,
  CATALOG_FACADE,
  CATALOG_SELLER_ASSISTANT_FACADE,
  type CatalogFacade,
  type CatalogAssistantFacade,
  type CatalogSellerAssistantFacade,
} from '../../catalog';
import { SELLERS_FACADE, type SellersFacade } from '../../sellers';
import { ORDERING_FACADE, type OrderingFacade } from '../../ordering';
import { PROMOTIONS_FACADE, type PromotionsFacade } from '../../promotions';
import { REVIEWS_FACADE, type ReviewsFacade } from '../../reviews';
import { SHIPPING_FACADE, type ShippingFacade } from '../../shipping';
import { SUPPORT_CONTACT_FACADE, type SupportContactFacade } from '../../notifications';
import { SEARCH_ASSISTANT_FACADE, type SearchAssistantFacade } from '../../search';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
import { CUSTOMERS_READ_FACADE, type CustomersReadFacade } from '../../customers';
import { AiGateway } from '../../../platform/ai/ai-gateway';
import { AiUsageReport } from '../../../platform/ai/usage/ai-usage-report';
import type { AppConfig } from '../../../platform/config/app-config';
import { APP_CONFIG } from '../../../platform/config/config.module';
import { LocaleCatalogues } from '../../../platform/i18n/locale-catalogues';
import {
  SERVICE_AREA_READER,
  type ServiceAreaReader,
} from '../../../platform/market-config/service-area-reader';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import {
  SUBJECT_KEY_SERVICE,
  type SubjectKeyService,
} from '../../../platform/subject-keys/subject-key-service';
import { ASSISTANT_RUNTIME, type AssistantRuntime } from '../application/ports/assistant-runtime';
import {
  ASSISTANT_SETTINGS_REPOSITORY,
  type AssistantSettingsRepository,
} from '../application/ports/assistant-settings.repository';
import { ASSISTANT_TOOLS, type AssistantTools } from '../application/ports/assistant-tools';
import {
  CONVERSATION_REPOSITORY,
  type ConversationRepository,
} from '../application/ports/conversation.repository';
import { GUEST_TOKENS, type GuestTokens } from '../application/ports/guest-tokens';
import { MARKET_CALENDAR, type MarketCalendar } from '../application/ports/market-calendar';
import {
  ASSISTANT_BLOCKED_WORDS,
  type AssistantBlockedWords,
} from '../application/ports/blocked-words';
import { LiveBlockedWords } from '../../../platform/content-filter/live-blocked-words';
import { LiveAssistantBlockedWords } from './live-assistant-blocked-words';
import { MESSAGE_LIMITS, type MessageLimits } from '../application/ports/message-limits';
import { PREVIEW_TOKENS, type PreviewTokens } from '../application/ports/preview-tokens';
import { QUICK_PROMPTS, type QuickPrompts } from '../application/ports/quick-prompts';
import { SPEND_REPOSITORY, type SpendRepository } from '../application/ports/spend.repository';
import {
  FEEDBACK_REPOSITORY,
  type FeedbackRepository,
} from '../application/ports/feedback.repository';
import {
  INSIGHTS_REPOSITORY,
  type InsightsRepository,
} from '../application/ports/insights.repository';
import {
  CHANGE_SET_REPOSITORY,
  type ChangeSetRepository,
} from '../application/ports/change-set.repository';
import { PrismaChangeSetRepository } from './prisma-change-set.repository';
import { CatalogueQuickPrompts } from './catalogue-quick-prompts';
import { CryptoGuestTokens } from './crypto-guest-tokens';
import { HmacPreviewTokens } from './hmac-preview-tokens';
import { BasketAssistantTools } from './basket-assistant-tools';
import { FacadeAssistantTools } from './facade-assistant-tools';
import { ServiceAssistantTools } from './service-assistant-tools';
import { FacadeSellerAssistantTools } from './facade-seller-assistant-tools';
import { FacadeBasketSources } from './facade-basket-sources';
import {
  GatewayAssistantRuntime,
  GatewaySellerAssistantRuntime,
  GatewaySellerFileRuntime,
  GatewayListPhotoRuntime,
} from './gateway-assistant-runtime';
import { PRICING_SELLER_ASSISTANT_FACADE, type PricingSellerAssistantFacade } from '../../pricing';
import {
  INVENTORY_SELLER_ASSISTANT_FACADE,
  type InventorySellerAssistantFacade,
} from '../../inventory';
import { FacadePriceListSource } from './facade-price-list-source';
import { FacadeSellerTodaySource } from './facade-seller-today-source';
import { SELLER_TODAY_SOURCE, type SellerTodaySource } from '../application/ports/seller-today';
import { PRICE_LIST_SOURCE, type PriceListSource } from '../application/ports/price-list-source';
import { MembershipsSellerEntitlements } from './memberships-seller-entitlements';
import {
  PrismaSellerSettingsRepository,
  PrismaSellerUsageRepository,
} from './prisma-seller-assistant.repositories';
import { MEMBERSHIPS_FACADE, type MembershipsFacade } from '../../memberships';
import {
  SELLER_ASSISTANT_ENTITLEMENTS,
  SELLER_ASSISTANT_RUNTIME,
  SELLER_FILE_RUNTIME,
  SELLER_ASSISTANT_TOOLS,
  SELLER_SETTINGS_REPOSITORY,
  SELLER_USAGE_REPOSITORY,
  type SellerAssistantEntitlements,
  type SellerAssistantRuntime,
  type SellerFileRuntime,
  type SellerAssistantTools,
  type SellerSettingsRepository,
  type SellerUsageRepository,
} from '../application/ports/seller-assistant';
import { PrismaAssistantSettingsRepository } from './prisma-assistant-settings.repository';
import { PrismaConversationRepository } from './prisma-conversation.repository';
import { PrismaFeedbackRepository } from './prisma-feedback.repository';
import { PrismaInsightsRepository } from './prisma-insights.repository';
import { PrismaSpendRepository } from './prisma-spend.repository';
import { RegistryMarketCalendar } from './registry-market-calendar';
import { SubjectMessageLimits } from './subject-message-limits';

/** Binds the ports of assistant. Only this layer may reach `PrismaService`, the config and the model. */
export const assistantProviders: readonly FactoryProvider[] = [
  {
    provide: ASSISTANT_SETTINGS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AssistantSettingsRepository =>
      new PrismaAssistantSettingsRepository(prisma),
  },
  {
    provide: ASSISTANT_RUNTIME,
    inject: [AiGateway],
    useFactory: (gateway: AiGateway): AssistantRuntime => new GatewayAssistantRuntime(gateway),
  },
  // The seller assistant (phase 0): its Market settings, a seller team's use, the seller's plan
  // through memberships' single entitlement function, and the gateway's seller chat.
  {
    provide: SELLER_SETTINGS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerSettingsRepository =>
      new PrismaSellerSettingsRepository(prisma),
  },
  // The ChangeSet engine's store (phase 1).
  {
    provide: CHANGE_SET_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ChangeSetRepository =>
      new PrismaChangeSetRepository(prisma),
  },
  {
    provide: SELLER_USAGE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerUsageRepository =>
      new PrismaSellerUsageRepository(prisma),
  },
  {
    provide: SELLER_ASSISTANT_ENTITLEMENTS,
    inject: [MEMBERSHIPS_FACADE],
    useFactory: (memberships: MembershipsFacade): SellerAssistantEntitlements =>
      new MembershipsSellerEntitlements(memberships),
  },
  {
    provide: SELLER_ASSISTANT_RUNTIME,
    inject: [AiGateway],
    useFactory: (gateway: AiGateway): SellerAssistantRuntime =>
      new GatewaySellerAssistantRuntime(gateway),
  },
  {
    provide: SELLER_FILE_RUNTIME,
    inject: [AiGateway],
    useFactory: (gateway: AiGateway): SellerFileRuntime => new GatewaySellerFileRuntime(gateway),
  },
  {
    provide: LIST_PHOTO_RUNTIME,
    inject: [AiGateway],
    useFactory: (gateway: AiGateway): ListPhotoRuntime => new GatewayListPhotoRuntime(gateway),
  },
  { provide: LIST_PHOTO_PREPARER, useFactory: () => new SharpListPhotoPreparer() },
  {
    provide: PRICE_LIST_SOURCE,
    inject: [
      CATALOG_SELLER_ASSISTANT_FACADE,
      MarketRegistry,
      PRICING_SELLER_ASSISTANT_FACADE,
      INVENTORY_SELLER_ASSISTANT_FACADE,
    ],
    useFactory: (
      catalog: CatalogSellerAssistantFacade,
      markets: MarketRegistry,
      pricing: PricingSellerAssistantFacade,
      inventory: InventorySellerAssistantFacade,
    ): PriceListSource => new FacadePriceListSource(catalog, markets, pricing, inventory),
  },
  {
    provide: SELLER_TODAY_SOURCE,
    inject: [CATALOG_SELLER_ASSISTANT_FACADE, INVENTORY_SELLER_ASSISTANT_FACADE],
    useFactory: (
      catalog: CatalogSellerAssistantFacade,
      inventory: InventorySellerAssistantFacade,
    ): SellerTodaySource => new FacadeSellerTodaySource(catalog, inventory),
  },
  {
    provide: SELLER_ASSISTANT_TOOLS,
    inject: [CATALOG_SELLER_ASSISTANT_FACADE],
    useFactory: (catalog: CatalogSellerAssistantFacade): SellerAssistantTools =>
      new FacadeSellerAssistantTools(catalog),
  },
  {
    provide: CONVERSATION_REPOSITORY,
    inject: [PrismaService, SUBJECT_KEY_SERVICE],
    useFactory: (prisma: PrismaService, keys: SubjectKeyService): ConversationRepository =>
      new PrismaConversationRepository(prisma, keys),
  },
  {
    provide: FEEDBACK_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): FeedbackRepository => new PrismaFeedbackRepository(prisma),
  },
  {
    provide: INSIGHTS_REPOSITORY,
    inject: [PrismaService, SUBJECT_KEY_SERVICE, AiUsageReport],
    useFactory: (
      prisma: PrismaService,
      keys: SubjectKeyService,
      usage: AiUsageReport,
    ): InsightsRepository => new PrismaInsightsRepository(prisma, keys, usage.for('assistant')),
  },
  {
    provide: SPEND_REPOSITORY,
    inject: [PrismaService, AiUsageReport],
    useFactory: (prisma: PrismaService, usage: AiUsageReport): SpendRepository =>
      new PrismaSpendRepository(prisma, usage.for('assistant')),
  },
  {
    provide: ASSISTANT_TOOLS,
    inject: [
      SEARCH_ASSISTANT_FACADE,
      CATALOG_ASSISTANT_FACADE,
      SUPPORT_CONTACT_FACADE,
      SELLERS_FACADE,
      SERVICE_AREA_READER,
      CART_ASSISTANT_FACADE,
      SETTINGS_FACADE,
      CATALOG_FACADE,
      CUSTOMERS_READ_FACADE,
      SHIPPING_FACADE,
      REVIEWS_FACADE,
      PROMOTIONS_FACADE,
      ORDERING_FACADE,
    ],
    useFactory: (
      search: SearchAssistantFacade,
      catalog: CatalogAssistantFacade,
      support: SupportContactFacade,
      sellers: SellersFacade,
      areas: ServiceAreaReader,
      cart: CartAssistantFacade,
      settings: SettingsFacade,
      catalogFacts: CatalogFacade,
      customers: CustomersReadFacade,
      shipping: ShippingFacade,
      reviews: ReviewsFacade,
      promotions: PromotionsFacade,
      ordering: OrderingFacade,
    ): AssistantTools =>
      // The buyer service tools (stage 4) wrap the rest. `plan_basket` wraps the read tools: the
      // list is searched with the buyer's own context and the Market's cart mode comes from
      // settings (an unreadable store answers multi-store).
      new ServiceAssistantTools(
        new BasketAssistantTools(
          new FacadeAssistantTools(search, catalog, support, sellers, areas, cart, settings),
          new FacadeBasketSources(
            search,
            (context) => settings.cartMode(context),
            async (context, offerId) => {
              const read = await cart.offerUnits(context, offerId);
              return read.ok
                ? ok(
                    read.value.units.map((unit) => ({
                      variantId: unit.variantId,
                      unitPrice: unit.unitPrice,
                      maxQuantity: unit.maxQuantity,
                    })),
                  )
                : read;
            },
            {
              // Stage 5: the diet facts are catalog's (fail closed), the saved profile is the
              // buyer's own (DA5, with consent), and the Market's buyer display switch gates both.
              dietFacts: (context, offerIds) =>
                catalogFacts.dietFacts(context, offerIds as Id<'Offer'>[]),
              profile: async (context) => {
                const read = await customers.ownFoodPreferences(context, 'assistant-basket');
                if (!read.ok) return read;
                // Never "no profile": the plan would then ignore a saved allergy.
                if (read.value.status === 'consent-outdated') {
                  return err({ code: 'consent-outdated' as const });
                }
                return ok(
                  read.value.status === 'saved'
                    ? { allergens: read.value.allergens, diets: read.value.diets }
                    : null,
                );
              },
              display: async (context) => (await settings.foodDataSettings(context)).buyerDisplay,
            },
          ),
        ),
        shipping,
        areas,
        sellers,
        reviews,
        promotions,
        ordering,
      ),
  },
  {
    provide: MESSAGE_LIMITS,
    inject: [SubjectRateLimits],
    useFactory: (counters: SubjectRateLimits): MessageLimits => new SubjectMessageLimits(counters),
  },
  {
    provide: GUEST_TOKENS,
    useFactory: (): GuestTokens => new CryptoGuestTokens(),
  },
  {
    provide: MARKET_CALENDAR,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): MarketCalendar => new RegistryMarketCalendar(markets),
  },
  {
    provide: PREVIEW_TOKENS,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): PreviewTokens =>
      new HmacPreviewTokens(config.assistantPreviewTokenKey),
  },
  {
    provide: ASSISTANT_BLOCKED_WORDS,
    inject: [LiveBlockedWords],
    useFactory: (live: LiveBlockedWords): AssistantBlockedWords =>
      new LiveAssistantBlockedWords(live),
  },
  {
    provide: QUICK_PROMPTS,
    inject: [MarketRegistry, LocaleCatalogues],
    useFactory: (markets: MarketRegistry, catalogues: LocaleCatalogues): QuickPrompts =>
      new CatalogueQuickPrompts(markets, catalogues),
  },
];
