import { CERTIFICATION_FACADE, type CertificationFacade } from '../../certification';
import type { FactoryProvider } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { CLOCK } from '../../../platform/clock/clock.module';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { LINK_TARGETS, type LinkTargets } from '../application/ports/link-targets';
import { PAGE_TRANSLATIONS, type PageTranslations } from '../application/ports/page-translations';
import { LANGUAGES_FACADE, type LanguagesFacade } from '../../languages';
import { FacadePageTranslations } from './facade-page-translations';
import { MEMBERSHIPS_FACADE, type MembershipsFacade } from '../../memberships';
import { PLAN_PROGRAMS, type PlanPrograms } from '../application/ports/plan-programs';
import { FacadePlanPrograms } from './facade-plan-programs';
import { PAGE_SEEDS, type PageSeeds } from '../application/ports/page-seeds';
import { FilePageSeeds } from './seed/file-page-seeds';
import { FileFooterDefaults } from './seed/file-footer-defaults';
import { FOOTER_DEFAULTS, type FooterDefaults } from '../application/ports/footer-defaults';
import { POPUP_REPOSITORY, type PopupRepository } from '../application/ports/popup.repository';
import {
  SHOWCASE_CLAIM_TERMS,
  type ShowcaseClaimTerms,
} from '../application/ports/showcase-claim-terms';
import {
  SHOWCASE_REPOSITORY,
  type ShowcaseRepository,
} from '../application/ports/showcase.repository';
import { PAGE_REPOSITORY, type PageRepository } from '../application/ports/page.repository';
import {
  PAGE_SCHEDULE_REPOSITORY,
  type PageScheduleRepository,
} from '../application/ports/page-schedule.repository';
import { PrismaPageScheduleRepository } from './prisma-page-schedule.repository';
import { SLIDE_REPOSITORY, type SlideRepository } from '../application/ports/slide.repository';
import {
  LEGAL_TOPIC_GATE,
  type LegalTopicGate,
} from '../../../platform/market-config/legal-topics';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  CATALOG_ASSISTANT_FACADE,
  CATALOG_FACADE,
  CATALOG_INDEX_FACADE,
  type CatalogAssistantFacade,
  type CatalogFacade,
  type CatalogIndexFacade,
} from '../../catalog';
import { SELLERS_FACADE, type SellersFacade } from '../../sellers';
import { SLIDE_TARGETS, type SlideTargets } from '../application/ports/slide-targets';
import { FacadeLinkTargets } from './facade-link-targets';
import { FacadeSlideTargets } from './facade-slide-targets';
import { CAMPAIGN_DISPLAY } from '../application/ports/campaign-display';
import {
  GUEST_SIGN_UP_FORMS,
  type GuestSignUpForms,
} from '../application/ports/guest-sign-up-forms';
import { POPUP_OFFERS } from '../application/ports/popup-offers';
import {
  BRAND_REFERENCE_STORE,
  type BrandReferenceStore,
} from '../application/ports/brand-reference.store';
import { PrismaBrandReferenceStore } from './prisma-brand-reference.store';
import { POPUP_STATS } from '../application/ports/popup-stats';
import { PopupStatsSourceRegistry } from './popup-stats-registry';
import { SITE_OFFERS, type SiteOffersRegistry } from '../application/ports/site-offers';
import { OfferSourcesRegistry } from './site-offers-registry';
import { SITE_BLOCKED_WORDS, type SiteBlockedWords } from '../application/ports/site-blocked-words';
import { ContentFilter } from '../../../platform/content-filter/content-filter';
import { POPUP_TERMS, type PopupTerms } from '../application/ports/popup-terms';
import { IntlPopupTerms } from './intl-popup-terms';
import { MARKET_ZONES, type MarketZones } from '../application/ports/market-zones';
import { RegistryMarketZones } from './registry-market-zones';
import { CampaignDisplaySources } from './campaign-display-registry';
import { OffersRegistry } from './popup-offers-registry';
import { APP_CONFIG } from '../../../platform/config/config.module';
import type { AppConfig } from '../../../platform/config/app-config';
import { SEO_ENVIRONMENT, type SeoEnvironment } from '../application/ports/seo-environment';
import {
  SEO_SETTINGS_REPOSITORY,
  type SeoSettingsRepository,
} from '../application/ports/seo-settings.repository';
import { PrismaPageRepository } from './prisma-page.repository';
import { PrismaSeoSettingsRepository } from './prisma-seo-settings.repository';
import {
  SLIDE_IMAGE_PROCESSOR,
  type SlideImageProcessor,
} from '../application/ports/slide-image-processor';
import { SLIDE_IMAGE_STORE, type SlideImageStore } from '../application/ports/slide-image.store';
import {
  SEO_IMAGE_PROCESSOR,
  type SeoImageProcessor,
} from '../application/ports/seo-image-processor';
import { SEO_IMAGE_STORE, type SeoImageStore } from '../application/ports/seo-image.store';
import { PrismaSeoImageStore } from './prisma-seo-image.store';
import { SharpSeoImageProcessor } from './sharp-seo-image-processor';
import { PrismaSlideImageStore } from './prisma-slide-image.store';
import {
  SITE_LOGO_PROCESSOR,
  type SiteLogoProcessor,
} from '../application/ports/site-logo-processor';
import { SITE_LOGO_STORE, type SiteLogoStore } from '../application/ports/site-logo.store';
import {
  APPEARANCE_LOOK_STORE,
  type AppearanceLookStore,
} from '../application/ports/appearance-look.store';
import {
  PAGE_LAYOUT_REPOSITORY,
  type PageLayoutRepository,
} from '../application/ports/page-layout.repository';
import { PrismaPageLayoutRepository } from './prisma-page-layout.repository';
import { PrismaAppearanceLookStore } from './prisma-appearance-look.store';
import {
  SEARCH_SETTINGS_STORE,
  type SearchSettingsStore,
} from '../application/ports/search-settings.store';
import { PrismaSearchSettingsStore } from './prisma-search-settings.store';
import {
  POPUP_SETTINGS_STORE,
  type PopupSettingsStore,
} from '../application/ports/popup-settings.store';
import { PrismaPopupSettingsStore } from './prisma-popup-settings.store';
import { FOOTER_STORE, type FooterStore } from '../application/ports/footer.store';
import { PrismaFooterStore } from './prisma-footer.store';
import { MEGA_MENU_STORE, type MegaMenuStore } from '../application/ports/mega-menu.store';
import {
  MEGA_MENU_SETTINGS_STORE,
  type MegaMenuSettingsStore,
} from '../application/ports/mega-menu-settings.store';
import { MENU_TARGETS, type MenuTargets } from '../application/ports/menu-targets';
import { SITE_TARGETS, type SiteTargets } from '../application/ports/site-targets';
import { FacadeSiteTargets } from './facade-site-targets';
import { FacadeMenuTargets } from './facade-menu-targets';
import { PrismaMegaMenuSettingsStore } from './prisma-mega-menu-settings.store';
import { OPEN_SITE_MENUS } from '../domain/site-menu';
import {
  SITE_MENUS_OPEN,
  SITE_MENU_STORE,
  type SiteMenuStore,
} from '../application/ports/site-menu.store';
import { PrismaSiteMenuStore } from './prisma-site-menu.store';
import { PrismaMegaMenuStore } from './prisma-mega-menu.store';
import { SLIDER_STORE, type SliderStore } from '../application/ports/slider.store';
import { BRAND_TARGETS, type BrandTargets } from '../application/ports/brand-targets';
import { FacadeBrandTargets } from './facade-brand-targets';
import { PrismaSliderStore } from './prisma-slider.store';
import { PrismaSiteLogoStore } from './prisma-site-logo.store';
import { SharpSiteLogoProcessor } from './sharp-site-logo-processor';
import { SharpSlideImageProcessor } from './sharp-slide-image-processor';
import { PrismaPopupRepository } from './prisma-popup.repository';
import { PrismaShowcaseRepository } from './prisma-showcase.repository';
import { CertificationShowcaseClaimTerms } from './certification-showcase-claim-terms';
import { PrismaSlideRepository } from './prisma-slide.repository';

/** Binds the ports of the storefront. Only this layer may reach `PrismaService`. */
export const storefrontProviders: readonly FactoryProvider[] = [
  {
    provide: PAGE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PageRepository => new PrismaPageRepository(prisma),
  },
  {
    provide: PAGE_SCHEDULE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PageScheduleRepository =>
      new PrismaPageScheduleRepository(prisma),
  },
  {
    provide: PAGE_LAYOUT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PageLayoutRepository =>
      new PrismaPageLayoutRepository(prisma),
  },
  {
    provide: SLIDE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SlideRepository => new PrismaSlideRepository(prisma),
  },
  {
    provide: POPUP_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PopupRepository => new PrismaPopupRepository(prisma),
  },
  {
    provide: SHOWCASE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ShowcaseRepository => new PrismaShowcaseRepository(prisma),
  },
  {
    provide: SHOWCASE_CLAIM_TERMS,
    inject: [CERTIFICATION_FACADE],
    useFactory: (certification: CertificationFacade): ShowcaseClaimTerms =>
      new CertificationShowcaseClaimTerms(certification),
  },
  {
    provide: SEO_SETTINGS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SeoSettingsRepository =>
      new PrismaSeoSettingsRepository(prisma),
  },
  {
    provide: SEO_ENVIRONMENT,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): SeoEnvironment => ({
      ceiling: () => config.storefrontIndexing.ceiling,
      sampleDataLock: () => config.storefrontIndexing.sampleData,
    }),
  },
  {
    provide: SLIDE_IMAGE_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SlideImageStore => new PrismaSlideImageStore(prisma),
  },
  {
    provide: SLIDE_IMAGE_PROCESSOR,
    useFactory: (): SlideImageProcessor => new SharpSlideImageProcessor(),
  },
  {
    provide: SITE_LOGO_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SiteLogoStore => new PrismaSiteLogoStore(prisma),
  },
  {
    provide: APPEARANCE_LOOK_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AppearanceLookStore =>
      new PrismaAppearanceLookStore(prisma),
  },
  {
    provide: FOOTER_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): FooterStore => new PrismaFooterStore(prisma),
  },
  {
    provide: SITE_MENU_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SiteMenuStore => new PrismaSiteMenuStore(prisma),
  },
  { provide: SITE_MENUS_OPEN, inject: [], useFactory: () => OPEN_SITE_MENUS },
  {
    provide: POPUP_SETTINGS_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PopupSettingsStore => new PrismaPopupSettingsStore(prisma),
  },
  {
    provide: SEARCH_SETTINGS_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SearchSettingsStore =>
      new PrismaSearchSettingsStore(prisma),
  },
  {
    provide: MEGA_MENU_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MegaMenuStore => new PrismaMegaMenuStore(prisma),
  },
  {
    provide: MEGA_MENU_SETTINGS_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MegaMenuSettingsStore =>
      new PrismaMegaMenuSettingsStore(prisma),
  },
  {
    provide: MENU_TARGETS,
    inject: [CATALOG_FACADE, CATALOG_INDEX_FACADE, SELLERS_FACADE],
    useFactory: (
      catalog: CatalogFacade,
      tree: CatalogIndexFacade,
      sellers: SellersFacade,
    ): MenuTargets => new FacadeMenuTargets(catalog, tree, sellers),
  },
  {
    provide: SITE_TARGETS,
    inject: [CATALOG_FACADE, CATALOG_INDEX_FACADE, SELLERS_FACADE, LANGUAGES_FACADE],
    useFactory: (
      catalog: CatalogFacade,
      tree: CatalogIndexFacade,
      sellers: SellersFacade,
      languages: LanguagesFacade,
    ): SiteTargets => new FacadeSiteTargets(catalog, tree, sellers, languages),
  },
  {
    provide: SLIDER_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SliderStore => new PrismaSliderStore(prisma),
  },
  {
    provide: BRAND_REFERENCE_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): BrandReferenceStore =>
      new PrismaBrandReferenceStore(prisma),
  },
  {
    provide: BRAND_TARGETS,
    inject: [CATALOG_FACADE],
    useFactory: (catalog: CatalogFacade): BrandTargets => new FacadeBrandTargets(catalog),
  },
  {
    provide: SITE_LOGO_PROCESSOR,
    useFactory: (): SiteLogoProcessor => new SharpSiteLogoProcessor(),
  },
  {
    provide: SEO_IMAGE_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SeoImageStore => new PrismaSeoImageStore(prisma),
  },
  {
    provide: SEO_IMAGE_PROCESSOR,
    useFactory: (): SeoImageProcessor => new SharpSeoImageProcessor(),
  },
  {
    provide: SLIDE_TARGETS,
    inject: [CATALOG_FACADE, CATALOG_ASSISTANT_FACADE, SELLERS_FACADE, MarketRegistry],
    useFactory: (
      catalog: CatalogFacade,
      categories: CatalogAssistantFacade,
      sellers: SellersFacade,
      markets: MarketRegistry,
    ): SlideTargets => new FacadeSlideTargets(catalog, categories, sellers, markets),
  },
  // Promotions owns offers and registers itself here (see the registry's note); until then a popup
  // that advertises an offer is hidden.
  {
    provide: POPUP_OFFERS,
    inject: [SITE_OFFERS, CLOCK],
    useFactory: (siteOffers: SiteOffersRegistry, clock: Clock) =>
      new OffersRegistry(siteOffers, clock),
  },
  { provide: SITE_OFFERS, inject: [], useFactory: () => new OfferSourcesRegistry() },
  // Marketing owns campaigns and registers itself here; until then no campaign decides anything.
  {
    provide: CAMPAIGN_DISPLAY,
    inject: [CLOCK],
    useFactory: (clock: Clock) => new CampaignDisplaySources(clock),
  },
  // Engagement counts what buyers are shown and registers itself here.
  { provide: POPUP_STATS, inject: [], useFactory: () => new PopupStatsSourceRegistry() },
  {
    provide: POPUP_TERMS,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): PopupTerms => new IntlPopupTerms(markets),
  },
  {
    provide: GUEST_SIGN_UP_FORMS,
    inject: [LEGAL_TOPIC_GATE],
    useFactory: (legal: LegalTopicGate): GuestSignUpForms => ({
      openIn: (context) => legal.isOpen(context, 'guest-sign-up-forms'),
    }),
  },
  {
    provide: MARKET_ZONES,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): MarketZones => new RegistryMarketZones(markets),
  },
  {
    provide: SITE_BLOCKED_WORDS,
    inject: [ContentFilter],
    useFactory: (filter: ContentFilter): SiteBlockedWords => ({
      termsFor: (market) => filter.termsOf(market),
    }),
  },
  {
    provide: LINK_TARGETS,
    inject: [CATALOG_ASSISTANT_FACADE, SELLERS_FACADE],
    useFactory: (tree: CatalogAssistantFacade, sellers: SellersFacade): LinkTargets =>
      new FacadeLinkTargets(tree, sellers),
  },
  {
    provide: PAGE_TRANSLATIONS,
    inject: [LANGUAGES_FACADE],
    useFactory: (languages: LanguagesFacade): PageTranslations =>
      new FacadePageTranslations(languages),
  },
  {
    provide: PLAN_PROGRAMS,
    inject: [MEMBERSHIPS_FACADE],
    useFactory: (memberships: MembershipsFacade): PlanPrograms =>
      new FacadePlanPrograms(memberships),
  },
  { provide: PAGE_SEEDS, inject: [], useFactory: (): PageSeeds => new FilePageSeeds() },
  {
    provide: FOOTER_DEFAULTS,
    inject: [],
    useFactory: (): FooterDefaults => new FileFooterDefaults(),
  },
];
