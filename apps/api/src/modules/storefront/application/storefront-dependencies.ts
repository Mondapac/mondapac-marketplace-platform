import type { ServiceAreaReader } from '../../../platform/market-config/service-area-reader';
import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { ChangeActorSource, ChangeTrail } from '../../../platform/audit/change-trail';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { ContentLanguages } from '../../../platform/languages/content-languages';
import type { MarketLocales } from '../../../platform/languages/market-locales';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { ObjectStore } from '../../../platform/storage/object-store';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { SiteMenu } from '../domain/site-menu';
import type { PageRepository } from './ports/page.repository';
import type { PageScheduleRepository } from './ports/page-schedule.repository';
import type { PageLayoutRepository } from './ports/page-layout.repository';
import type { LinkTargets } from './ports/link-targets';
import type { PageTranslations } from './ports/page-translations';
import type { PageSeeds } from './ports/page-seeds';
import type { PlanPrograms } from './ports/plan-programs';
import type { GuestSignUpForms } from './ports/guest-sign-up-forms';
import type { MarketZones } from './ports/market-zones';
import type { SlideImageProcessor } from './ports/slide-image-processor';
import type { SlideImageStore } from './ports/slide-image.store';
import type { SiteLogoProcessor } from './ports/site-logo-processor';
import type { AppearanceLookStore } from './ports/appearance-look.store';
import type { FooterStore } from './ports/footer.store';
import type { FooterDefaults } from './ports/footer-defaults';
import type { MegaMenuStore } from './ports/mega-menu.store';
import type { MegaMenuSettingsStore } from './ports/mega-menu-settings.store';
import type { MenuTargets } from './ports/menu-targets';
import type { SiteMenuStore } from './ports/site-menu.store';
import type { SiteTargets } from './ports/site-targets';
import type { SearchSettingsStore } from './ports/search-settings.store';
import type { SiteLogoStore } from './ports/site-logo.store';
import type { CampaignDisplay } from './ports/campaign-display';
import type { PopupOffers } from './ports/popup-offers';
import type { SiteOfferSource } from './ports/site-offers';
import type { PopupStatsSource } from './ports/popup-stats';
import type { PopupTerms } from './ports/popup-terms';
import type { PopupRepository } from './ports/popup.repository';
import type { PopupSettingsStore } from './ports/popup-settings.store';
import type { ShowcaseClaimTerms } from './ports/showcase-claim-terms';
import type { ShowcaseRepository } from './ports/showcase.repository';
import type { SiteBlockedWords } from './ports/site-blocked-words';
import type { SlideRepository } from './ports/slide.repository';
import type { SlideTargets } from './ports/slide-targets';
import type { SliderStore } from './ports/slider.store';
import type { BrandReferenceStore } from './ports/brand-reference.store';
import type { BrandTargets } from './ports/brand-targets';
import type { SeoEnvironment, SeoManageProbe } from './ports/seo-environment';
import type { SeoSettingsRepository } from './ports/seo-settings.repository';
import type { SeoImageProcessor } from './ports/seo-image-processor';
import type { SeoImageStore } from './ports/seo-image.store';

/** What every storefront use case may need; one object built from the same ports. */
export interface StorefrontDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly pages: PageRepository;
  /** Scheduled publishes and returns (page editor PR 4.1); absent: no page has a schedule. */
  readonly schedules?: PageScheduleRepository;
  /** The page layouts admins saved (page editor PR 3.1); absent: none can be used. */
  readonly layouts?: PageLayoutRepository;
  readonly slides: SlideRepository;
  readonly popups: PopupRepository;
  /** The showcase library and the pages' showcase placements (design v5). */
  readonly showcases: ShowcaseRepository;
  /** The slider library and the pages' slider placements (slider design v5). */
  readonly sliders: SliderStore;
  /** What the links of a page's sliders lead to, for the public read. */
  readonly siteTargets: SiteTargets;
  readonly brands: BrandTargets;
  /** Whether a showcase text names a certification (certification's claim terms). */
  readonly claimTerms: ShowcaseClaimTerms;
  readonly targets: SlideTargets;
  /** The Market's delivery areas, which a popup may be aimed at. */
  readonly areas: Pick<ServiceAreaReader, 'directoryOf'>;
  /** The offer a popup advertises (promotions' public facade). */
  readonly offers: PopupOffers;
  /** The offers buyer-site slides follow (slider PR 1.5). */
  readonly siteOffers: SiteOfferSource;
  /** When campaigns show their popups, slides and showcases; absent: they decide nothing. */
  readonly campaignDisplay?: CampaignDisplay;
  /** The words next to an offer, written from the offer itself. */
  readonly terms: PopupTerms;
  /** The slide image library and the shared image pipeline (file storage pilot F9). */
  readonly slideImages: SlideImageStore;
  readonly imageProcessor: SlideImageProcessor;
  readonly objectStore: ObjectStore;
  /** Site paths of link targets (the category tree, the store address of a seller). */
  readonly links: LinkTargets;
  /** The blocked words of catalogue and shop texts: the editors warn on them (phase 5). */
  readonly blockedWords: SiteBlockedWords;
  readonly audit: AuditWriter;
  /** Spends the admin proof of `storefront.legal-page.publish` in the unit of a legal publish. */
  readonly stepUp: StepUpProofConsumer;
  /** The page published events (a published information page's texts go to translation). */
  readonly outbox: OutboxWriter;
  /** The translations of the information pages' texts (languages' facade). */
  readonly pageTranslations: PageTranslations;
  /** The Market's starting texts of system pages (footer pages phase 1); absent: none. */
  readonly pageSeeds?: PageSeeds;
  /** The programs of the plan builder (memberships); absent: no page shows one. */
  readonly planPrograms?: PlanPrograms;
  /** The Market's time zone, for a showcase's weekly recurrence (phase 5); absent: not shown. */
  readonly zones?: MarketZones;
  /** Whether the Market may show sign-up forms to guests; absent: it may not. */
  readonly guestSignUpForms?: GuestSignUpForms;
  /** Names the admins behind a version (identity's change-actors rule); absent: not named. */
  readonly actors?: ChangeActorSource;
  /**
   * The left and Browse menus' own history and the menus whose editor is the new one (Menus PR
   * 3.1): the older navigation form leaves their sections alone. Absent: none moved.
   */
  readonly siteMenus?: SiteMenuStore;
  readonly openMenus?: ReadonlySet<SiteMenu>;
  /** How often popups were shown (engagement registers itself); absent: the list says Unknown. */
  readonly popupStats?: PopupStatsSource;
  /** The names of the sellers a popup is aimed at; absent: not named. */
  readonly menuTargets?: MenuTargets;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/** What the SEO settings use cases need (package S1): the unit, audit and clock, and the SEO ports. */
export interface SeoDependencies extends Pick<
  StorefrontDependencies,
  'unitOfWork' | 'audit' | 'clock'
> {
  /** The Market's SEO settings history, the server facts around the indexing switch, and the change trail. */
  readonly seoSettings: SeoSettingsRepository;
  readonly seoEnvironment: SeoEnvironment;
  readonly trail: ChangeTrail;
  readonly outbox: OutboxWriter;
  /** Spends the admin proof of `storefront.seo.change-protected` in the unit of the change. */
  readonly stepUp: StepUpProofConsumer;
  /** Whether the caller holds `storefront.seo.manage` (a restore of a protected field asks). */
  readonly seoManageProbe: SeoManageProbe;
}

/** What the site logo use cases need (storefront settings, Logo tab). */
export interface SiteLogoDependencies extends Pick<
  StorefrontDependencies,
  'unitOfWork' | 'audit' | 'clock' | 'ids' | 'objectStore'
> {
  readonly siteLogos: SiteLogoStore;
  readonly logoProcessor: SiteLogoProcessor;
}

/** What the appearance look use cases need (storefront settings, Appearance tab). */
export interface AppearanceLookDependencies extends Pick<
  StorefrontDependencies,
  'unitOfWork' | 'audit' | 'clock'
> {
  readonly appearanceLooks: AppearanceLookStore;
  /** The Market's languages with their state, for the admin's list; null when they cannot be read. */
  readonly contentLanguages: ContentLanguages;
  /** The published languages, for what the store header offers. */
  readonly locales: Pick<MarketLocales, 'published'>;
}

/**
 * What the footer use cases need (CMS › Footer): the footer history, and the pages, categories,
 * blocked words, outbox and translations its links and texts depend on.
 */
export interface FooterDependencies extends Pick<
  StorefrontDependencies,
  | 'unitOfWork'
  | 'audit'
  | 'clock'
  | 'pages'
  | 'planPrograms'
  | 'links'
  | 'blockedWords'
  | 'outbox'
  | 'pageTranslations'
> {
  readonly footers: FooterStore;
  readonly footerDefaults: FooterDefaults;
}

/**
 * What the mega menu use cases need (CMS › Mega menus): the menus, and the pages, pictures,
 * categories and products their entries name.
 */
export interface MegaMenuDependencies extends Pick<
  StorefrontDependencies,
  | 'unitOfWork'
  | 'audit'
  | 'clock'
  | 'ids'
  | 'pages'
  | 'planPrograms'
  | 'slideImages'
  | 'blockedWords'
  | 'actors'
  | 'outbox'
> {
  readonly menus: MegaMenuStore;
  readonly menuSettings: MegaMenuSettingsStore;
  readonly menuTargets: MenuTargets;
}

/** What following catalog's brand merges needs: the content that names a brand by its id (PR 2.2). */
export interface BrandReferenceDependencies extends Pick<
  StorefrontDependencies,
  'unitOfWork' | 'audit' | 'clock' | 'ids' | 'outbox' | 'sliders' | 'showcases'
> {
  readonly menuSettings: MegaMenuSettingsStore;
  readonly brandReferences: BrandReferenceStore;
}

/** What the page picker of the menu editors needs. */
export type LinkPagesDependencies = Pick<
  StorefrontDependencies,
  'unitOfWork' | 'clock' | 'pages' | 'planPrograms'
>;

/**
 * What the use cases of the left menu and the Browse menu need (CMS › Menus): their history, the
 * older navigation page they start from, and the categories and products their entries name.
 */
export interface SiteMenuDependencies extends Pick<
  StorefrontDependencies,
  'unitOfWork' | 'audit' | 'clock' | 'pages' | 'planPrograms' | 'blockedWords' | 'actors' | 'outbox'
> {
  readonly siteMenus: SiteMenuStore;
  readonly menuTargets: MenuTargets;
  /** The menus whose writes are open; the others are still edited in the older Menus form. */
  readonly openMenus: ReadonlySet<SiteMenu>;
}

/**
 * What the public read of the left menu and the Browse menu and the translation of their texts
 * need: their history, the older navigation page it starts from, what their links lead to, and the
 * translations. No admin port.
 */
export interface PublicSiteMenuDependencies extends Pick<
  StorefrontDependencies,
  'unitOfWork' | 'clock' | 'pages' | 'planPrograms' | 'pageTranslations'
> {
  readonly siteMenus: SiteMenuStore;
  readonly siteTargets: SiteTargets;
}

/**
 * What the public read of the mega menus and the translation of their texts need: the menus, what
 * their links lead to, and the translations. No admin port.
 */
export interface PublicMegaMenuDependencies extends Pick<
  StorefrontDependencies,
  'unitOfWork' | 'clock' | 'pages' | 'planPrograms' | 'slideImages' | 'pageTranslations'
> {
  readonly menus: MegaMenuStore;
  readonly menuSettings: MegaMenuSettingsStore;
  readonly siteTargets: SiteTargets;
}

/**
 * What the slider use cases need (CMS › Sliders): the sliders, and the pages, pictures,
 * categories, products, sellers and brands their slides name.
 */
export interface SliderDependencies extends Pick<
  StorefrontDependencies,
  | 'unitOfWork'
  | 'audit'
  | 'clock'
  | 'ids'
  | 'pages'
  | 'planPrograms'
  | 'slideImages'
  | 'blockedWords'
  | 'actors'
  | 'links'
  | 'claimTerms'
  | 'sliders'
  | 'brands'
  | 'outbox'
  | 'pageTranslations'
  | 'siteOffers'
  | 'siteTargets'
  | 'zones'
> {
  readonly menuTargets: MenuTargets;
}

/**
 * What the translation of the sliders' words and their hourly health check need (PR 4.2): the
 * sliders, what their links lead to, the translations and the outbox. No admin port.
 */
export type SliderUpkeepDependencies = Pick<
  SliderDependencies,
  | 'unitOfWork'
  | 'clock'
  | 'pages'
  | 'planPrograms'
  | 'links'
  | 'brands'
  | 'sliders'
  | 'menuTargets'
  | 'outbox'
  | 'pageTranslations'
  | 'siteOffers'
  | 'slideImages'
  | 'zones'
>;

/** What the popup settings use cases need (popup upgrade PR 2.4). */
export interface PopupSettingsDependencies extends Pick<
  StorefrontDependencies,
  'unitOfWork' | 'audit' | 'clock'
> {
  readonly popupSettings: PopupSettingsStore;
}

/** What the buyer's read of the popups needs: the popups, and the Market's popup settings. */
export interface PublishedPopupDependencies extends StorefrontDependencies {
  readonly popupSettings: PopupSettingsStore;
}

/** What the site search settings use cases need (Settings › Storefront › Site search). */
export interface SearchSettingsDependencies extends Pick<
  StorefrontDependencies,
  'unitOfWork' | 'audit' | 'clock' | 'blockedWords'
> {
  readonly searchSettings: SearchSettingsStore;
  readonly menuTargets: MenuTargets;
}

/** What the SEO tab picture use cases need (SEO tab, phase 1): the share image and the site icon. */
export interface SeoImageDependencies extends Pick<
  StorefrontDependencies,
  'unitOfWork' | 'audit' | 'clock' | 'ids' | 'objectStore'
> {
  readonly seoImages: SeoImageStore;
  readonly seoImageProcessor: SeoImageProcessor;
}
