import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { CatalogModule } from '../catalog';
import { CertificationModule } from '../certification';
import {
  changeActorSourceOf,
  changeTrailProvider,
  IDENTITY_FACADE,
  IdentityModule,
} from '../identity';
import { LanguagesModule } from '../languages';
import { LEGAL_PAGE_VERSIONS, LegalModule, type LegalPageVersionsRegistry } from '../legal';
import { MembershipsModule } from '../memberships';
import { ListsModule, registerLists } from '../lists';
import { SellersModule } from '../sellers';
import { STOREFRONT_LISTS } from './application/saved-filters/list-definitions';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER } from '../../platform/audit/audit-writer';
import { CHANGE_ACTOR_SOURCE, CHANGE_TRAIL } from '../../platform/audit/change-trail';
import {
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { registerEvents } from '../../platform/events/event-catalogue';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { CLOCK } from '../../platform/clock/clock.module';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../platform/list-export';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { CONTENT_LANGUAGES } from '../../platform/languages/content-languages';
import { MARKET_LOCALES } from '../../platform/languages/market-locales';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { OBJECT_STORE } from '../../platform/storage/object-store';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import {
  SEO_ENVIRONMENT,
  SEO_MANAGE_PROBE,
  type SeoManageProbe,
} from './application/ports/seo-environment';
import { SEO_SETTINGS_REPOSITORY } from './application/ports/seo-settings.repository';
import { CheckStorefrontShowcaseRead } from './application/use-cases/check-showcase-read.use-case';
import { CheckStorefrontSliderRead } from './application/use-cases/check-slider-read.use-case';
import { CheckStorefrontSeoManage } from './application/use-cases/check-seo-manage.use-case';
import { RestoreStorefrontSeoSettings } from './application/use-cases/restore-seo-settings.use-case';
import { SetStorefrontProtectedSeoSettings } from './application/use-cases/set-protected-seo-settings.use-case';
import { SetStorefrontSeoSettings } from './application/use-cases/set-seo-settings.use-case';
import { ViewPublicStorefrontSeo } from './application/use-cases/view-public-seo.use-case';
import { ViewStorefrontSeoSettings } from './application/use-cases/view-seo-settings.use-case';
import { ViewStorefrontSeoSettingsHistory } from './application/use-cases/view-seo-settings-history.use-case';
import { STOREFRONT_STEP_UP_ACTIONS } from './contracts/step-up';
import { STOREFRONT_EVENTS } from './domain/events';
import { SEO_IMAGE_PROCESSOR } from './application/ports/seo-image-processor';
import { SEO_IMAGE_STORE } from './application/ports/seo-image.store';
import { ChooseStorefrontSiteIcon } from './application/use-cases/choose-site-icon.use-case';
import { ViewStorefrontSeoImagePreview } from './application/use-cases/view-seo-image-preview.use-case';
import { UploadStorefrontSeoShareImage } from './application/use-cases/upload-seo-share-image.use-case';
import { UploadStorefrontSiteIcon } from './application/use-cases/upload-site-icon.use-case';
import { ViewPublicStorefrontSeoMedia } from './application/use-cases/view-public-seo-media.use-case';
import { ViewStorefrontSeoShareImage } from './application/use-cases/view-seo-share-image.use-case';
import { ViewStorefrontSiteIcon } from './application/use-cases/view-site-icon.use-case';
import { ViewStorefrontSiteIconFile } from './application/use-cases/view-site-icon-file.use-case';
import { AdminSeoImageController } from './presentation/admin-seo-image.controller';
import { PublicSeoImageController } from './presentation/public-seo-image.controller';
import { AdminSeoController } from './presentation/admin-seo.controller';
import { PublicSeoController } from './presentation/public-seo.controller';
import { SLIDE_IMAGE_PROCESSOR } from './application/ports/slide-image-processor';
import { SLIDE_IMAGE_STORE } from './application/ports/slide-image.store';
import { ListStorefrontSlideImages } from './application/use-cases/list-slide-images.use-case';
import { UploadStorefrontSlideImage } from './application/use-cases/upload-slide-image.use-case';
import { ViewStorefrontSlideImage } from './application/use-cases/view-slide-image.use-case';
import { AdminSlideImageController } from './presentation/admin-slide-image.controller';
import { APPEARANCE_LOOK_STORE } from './application/ports/appearance-look.store';
import { POPUP_SETTINGS_STORE } from './application/ports/popup-settings.store';
import { SaveStorefrontPopupSettings } from './application/use-cases/save-popup-settings.use-case';
import { TurnStorefrontPopupsOff } from './application/use-cases/turn-popups-off.use-case';
import { TurnStorefrontPopupsOn } from './application/use-cases/turn-popups-on.use-case';
import { ViewStorefrontPopupSettings } from './application/use-cases/view-popup-settings.use-case';
import { AdminPopupSettingsController } from './presentation/admin-popup-settings.controller';
import { SEARCH_SETTINGS_STORE } from './application/ports/search-settings.store';
import { SaveStorefrontSearchSettings } from './application/use-cases/save-search-settings.use-case';
import { ViewPublicStorefrontSearchSettings } from './application/use-cases/view-public-search-settings.use-case';
import { ViewStorefrontSearchSettings } from './application/use-cases/view-search-settings.use-case';
import { AdminSearchSettingsController } from './presentation/admin-search-settings.controller';
import { PublicSearchSettingsController } from './presentation/public-search-settings.controller';
import { FOOTER_STORE } from './application/ports/footer.store';
import { FOOTER_DEFAULTS } from './application/ports/footer-defaults';
import { PublishStorefrontFooter } from './application/use-cases/publish-footer.use-case';
import { RestoreStorefrontFooterVersion } from './application/use-cases/restore-footer-version.use-case';
import { SaveStorefrontFooterDraft } from './application/use-cases/save-footer-draft.use-case';
import { SyncStorefrontFooterTexts } from './application/use-cases/sync-footer-texts.use-case';
import { ViewPublicStorefrontFooter } from './application/use-cases/view-public-footer.use-case';
import { ViewStorefrontFooter } from './application/use-cases/view-footer.use-case';
import { AdminFooterController } from './presentation/admin-footer.controller';
import { PublicFooterController } from './presentation/public-footer.controller';
import { syncFooterTextsJob } from './presentation/jobs/sync-footer-texts.job';
import { footerTextsSubscriptions } from './presentation/subscribers/footer-texts.subscriptions';
import { MEGA_MENU_SETTINGS_STORE } from './application/ports/mega-menu-settings.store';
import { SITE_MENUS_OPEN, SITE_MENU_STORE } from './application/ports/site-menu.store';
import { ListStorefrontSiteMenus } from './application/use-cases/list-site-menus.use-case';
import { ViewStorefrontSiteMenu } from './application/use-cases/view-site-menu.use-case';
import { SaveStorefrontSiteMenuDraft } from './application/use-cases/save-site-menu-draft.use-case';
import { PublishStorefrontSiteMenu } from './application/use-cases/publish-site-menu.use-case';
import { RestoreStorefrontSiteMenuVersion } from './application/use-cases/restore-site-menu-version.use-case';
import { ListStorefrontSiteMenuLinkPages } from './application/use-cases/list-site-menu-link-pages.use-case';
import { AdminSiteMenuController } from './presentation/admin-site-menu.controller';
import { MEGA_MENU_STORE } from './application/ports/mega-menu.store';
import { MENU_TARGETS } from './application/ports/menu-targets';
import { SITE_TARGETS } from './application/ports/site-targets';
import { ArchiveStorefrontMegaMenu } from './application/use-cases/archive-mega-menu.use-case';
import { CreateStorefrontMegaMenu } from './application/use-cases/create-mega-menu.use-case';
import { ListStorefrontLinkPages } from './application/use-cases/list-link-pages.use-case';
import { ListStorefrontMegaMenus } from './application/use-cases/list-mega-menus.use-case';
import { PublishStorefrontMegaMenu } from './application/use-cases/publish-mega-menu.use-case';
import { RenameStorefrontMegaMenu } from './application/use-cases/rename-mega-menu.use-case';
import { RestoreStorefrontMegaMenuVersion } from './application/use-cases/restore-mega-menu-version.use-case';
import { SaveStorefrontMegaMenuDraft } from './application/use-cases/save-mega-menu-draft.use-case';
import { ViewStorefrontMegaMenu } from './application/use-cases/view-mega-menu.use-case';
import { ListStorefrontMegaMenuPages } from './application/use-cases/list-mega-menu-pages.use-case';
import { SaveStorefrontMegaMenuPages } from './application/use-cases/save-mega-menu-pages.use-case';
import { SaveStorefrontMegaMenuSettings } from './application/use-cases/save-mega-menu-settings.use-case';
import { SyncStorefrontMegaMenuTexts } from './application/use-cases/sync-mega-menu-texts.use-case';
import { ViewPublicStorefrontMegaMenu } from './application/use-cases/view-public-mega-menu.use-case';
import { ViewStorefrontMegaMenuSettings } from './application/use-cases/view-mega-menu-settings.use-case';
import { AdminMegaMenuSettingsController } from './presentation/admin-mega-menu-settings.controller';
import { AdminMegaMenuController } from './presentation/admin-mega-menu.controller';
import { PublicMegaMenuController } from './presentation/public-mega-menu.controller';
import { megaMenuTextsSubscriptions } from './presentation/subscribers/mega-menu-texts.subscriptions';
import { siteMenuTextsSubscriptions } from './presentation/subscribers/site-menu-texts.subscriptions';
import { SyncStorefrontSiteMenuTexts } from './application/use-cases/sync-site-menu-texts.use-case';
import { ViewPublicStorefrontSiteMenus } from './application/use-cases/view-public-site-menus.use-case';
import { PublicSiteMenusController } from './presentation/public-site-menus.controller';
import { BRAND_TARGETS } from './application/ports/brand-targets';
import { PLAN_PROGRAMS } from './application/ports/plan-programs';
import { SLIDER_STORE } from './application/ports/slider.store';
import { ListStorefrontSliders } from './application/use-cases/list-sliders.use-case';
import { ViewStorefrontSlider } from './application/use-cases/view-slider.use-case';
import { CreateStorefrontSlider } from './application/use-cases/create-slider.use-case';
import { SaveStorefrontSliderDraft } from './application/use-cases/save-slider-draft.use-case';
import { SubmitStorefrontSlider } from './application/use-cases/submit-slider.use-case';
import { RenameStorefrontSlider } from './application/use-cases/rename-slider.use-case';
import { RestoreStorefrontSliderVersion } from './application/use-cases/restore-slider-version.use-case';
import { ArchiveStorefrontSlider } from './application/use-cases/archive-slider.use-case';
import { PublishStorefrontSlider } from './application/use-cases/publish-slider.use-case';
import { PauseStorefrontSlider } from './application/use-cases/pause-slider.use-case';
import { ResumeStorefrontSlider } from './application/use-cases/resume-slider.use-case';
import { TurnStorefrontSlideOff } from './application/use-cases/turn-slide-off.use-case';
import { TurnStorefrontSlideOn } from './application/use-cases/turn-slide-on.use-case';
import { AdminSliderController } from './presentation/admin-slider.controller';
import { SITE_LOGO_PROCESSOR } from './application/ports/site-logo-processor';
import { SITE_LOGO_STORE } from './application/ports/site-logo.store';
import { SaveStorefrontLook } from './application/use-cases/save-appearance-look.use-case';
import { ViewPublicStorefrontLook } from './application/use-cases/view-public-appearance-look.use-case';
import { ViewStorefrontLook } from './application/use-cases/view-appearance-look.use-case';
import { SaveStorefrontLogo } from './application/use-cases/save-site-logo.use-case';
import { UploadStorefrontLogoImage } from './application/use-cases/upload-site-logo-image.use-case';
import { ViewPublicStorefrontLogo } from './application/use-cases/view-public-site-logo.use-case';
import { ViewStorefrontLogoImage } from './application/use-cases/view-site-logo-image.use-case';
import { ViewStorefrontLogoPicture } from './application/use-cases/view-site-logo-picture.use-case';
import { ViewStorefrontLogo } from './application/use-cases/view-site-logo.use-case';
import { AdminAppearanceLookController } from './presentation/admin-appearance-look.controller';
import { AdminSiteLogoController } from './presentation/admin-site-logo.controller';
import {
  PublicSiteLogoController,
  PublicSiteLogoImageController,
} from './presentation/public-site-logo.controller';
import { PAGE_REPOSITORY } from './application/ports/page.repository';
import { PAGE_SCHEDULE_REPOSITORY } from './application/ports/page-schedule.repository';
import { PAGE_LAYOUT_REPOSITORY } from './application/ports/page-layout.repository';
import { ListStorefrontPageLayouts } from './application/use-cases/list-page-layouts.use-case';
import { SaveStorefrontPageLayout } from './application/use-cases/save-page-layout.use-case';
import { DeleteStorefrontPageLayout } from './application/use-cases/delete-page-layout.use-case';
import { AdminPageLayoutController } from './presentation/admin-page-layout.controller';
import { LINK_TARGETS } from './application/ports/link-targets';
import { PAGE_TRANSLATIONS } from './application/ports/page-translations';
import { PAGE_SEEDS } from './application/ports/page-seeds';
import { SLIDE_REPOSITORY } from './application/ports/slide.repository';
import { CAMPAIGN_DISPLAY } from './application/ports/campaign-display';
import { GUEST_SIGN_UP_FORMS } from './application/ports/guest-sign-up-forms';
import { POPUP_OFFERS } from './application/ports/popup-offers';
import { BRAND_CONTENT_USES, type BrandContentUsesRegistry } from '../catalog';
import { MoveStorefrontBrandReferences } from './application/use-cases/move-brand-references.use-case';
import { ViewBrandContentUses } from './application/use-cases/view-brand-content-uses.use-case';
import { BRAND_REFERENCE_STORE } from './application/ports/brand-reference.store';
import { brandMergeSubscriptions } from './presentation/subscribers/brand-merge.subscriptions';
import { POPUP_STATS } from './application/ports/popup-stats';
import { SITE_OFFERS } from './application/ports/site-offers';
import { SITE_BLOCKED_WORDS } from './application/ports/site-blocked-words';
import { POPUP_TERMS } from './application/ports/popup-terms';
import { MARKET_ZONES } from './application/ports/market-zones';
import { SERVICE_AREA_READER } from '../../platform/market-config/service-area-reader';
import { SLIDE_TARGETS } from './application/ports/slide-targets';
import type {
  AppearanceLookDependencies,
  FooterDependencies,
  MegaMenuDependencies,
  SiteMenuDependencies,
  PublicMegaMenuDependencies,
  PublicSiteMenuDependencies,
  SliderDependencies,
  BrandReferenceDependencies,
  PopupSettingsDependencies,
  PublishedPopupDependencies,
  SearchSettingsDependencies,
  SeoDependencies,
  SiteLogoDependencies,
  SeoImageDependencies,
  StorefrontDependencies,
} from './application/storefront-dependencies';
import { AddStorefrontModule } from './application/use-cases/add-module.use-case';
import { ArchiveStorefrontPage } from './application/use-cases/archive-page.use-case';
import { DeleteStorefrontPage } from './application/use-cases/delete-page.use-case';
import { CreateStorefrontPage } from './application/use-cases/create-page.use-case';
import { ListStorefrontPlanPrograms } from './application/use-cases/list-plan-programs.use-case';
import { ListStorefrontPages } from './application/use-cases/list-pages.use-case';
import { PublishStorefrontPage } from './application/use-cases/publish-page.use-case';
import { PublishStorefrontPageWithShowcases } from './application/use-cases/publish-page-with-showcases.use-case';
import { ScheduleStorefrontPage } from './application/use-cases/schedule-page.use-case';
import { ScheduleStorefrontPageWithShowcases } from './application/use-cases/schedule-page-with-showcases.use-case';
import { CancelStorefrontPageSchedule } from './application/use-cases/cancel-page-schedule.use-case';
import { RunStorefrontPageSchedules } from './application/use-cases/run-page-schedules.use-case';
import { purgeExpiredPopupPreviewsJob } from './presentation/jobs/purge-expired-popup-previews.job';
import { runPageSchedulesJob } from './presentation/jobs/run-page-schedules.job';
import { moveSlidesToSlidersJob } from './presentation/jobs/move-slides-to-sliders.job';
import { checkSliderHealthJob } from './presentation/jobs/check-slider-health.job';
import { CheckStorefrontSliderHealth } from './application/use-cases/check-slider-health.use-case';
import { SyncStorefrontSliderTexts } from './application/use-cases/sync-slider-texts.use-case';
import { sliderTextsSubscriptions } from './presentation/subscribers/slider-texts.subscriptions';
import { MoveStorefrontSlidesToSliders } from './application/use-cases/move-slides-to-sliders.use-case';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { RemoveStorefrontModule } from './application/use-cases/remove-module.use-case';
import { ReorderStorefrontModules } from './application/use-cases/reorder-modules.use-case';
import { SetStorefrontPageLayout } from './application/use-cases/set-page-layout.use-case';
import { NameStorefrontPageVersion } from './application/use-cases/name-page-version.use-case';
import { DiscardStorefrontPageDraft } from './application/use-cases/discard-page-draft.use-case';
import { RestoreStorefrontPageVersion } from './application/use-cases/restore-page-version.use-case';
import { UpdateStorefrontModule } from './application/use-cases/update-module.use-case';
import { UpdateStorefrontPageSettings } from './application/use-cases/update-page-settings.use-case';
import { ViewStorefrontCatalogue } from './application/use-cases/view-catalogue.use-case';
import { ViewStorefrontPage } from './application/use-cases/view-page.use-case';
import { ViewPublishedLandingPage } from './application/use-cases/view-published-landing-page.use-case';
import { ViewPublishedStorefrontSlides } from './application/use-cases/view-published-slides.use-case';
import { ViewPublishedStorefrontPage } from './application/use-cases/view-published-page.use-case';
import { SyncInfoPageTexts } from './application/use-cases/sync-info-page-texts.use-case';
import { infoPageTextsSubscriptions } from './presentation/subscribers/info-page-texts.subscriptions';
import { SyncPopupTexts } from './application/use-cases/sync-popup-texts.use-case';
import { popupTextsSubscriptions } from './presentation/subscribers/popup-texts.subscriptions';
import { SyncShowcaseTexts } from './application/use-cases/sync-showcase-texts.use-case';
import { showcaseTextsSubscriptions } from './presentation/subscribers/showcase-texts.subscriptions';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { ApproveStorefrontSlide } from './application/use-cases/approve-slide.use-case';
import { PauseStorefrontSlide } from './application/use-cases/pause-slide.use-case';
import { ReorderStorefrontSlides } from './application/use-cases/reorder-slides.use-case';
import { ResumeStorefrontSlide } from './application/use-cases/resume-slide.use-case';
import { SubmitStorefrontSlide } from './application/use-cases/submit-slide.use-case';
import { ArchiveStorefrontSlide } from './application/use-cases/archive-slide.use-case';
import { CreateStorefrontSlide } from './application/use-cases/create-slide.use-case';
import { ListStorefrontSlides } from './application/use-cases/list-slides.use-case';
import { PrepareStorefrontSlideCopy } from './application/use-cases/prepare-slide-copy.use-case';
import { RestoreStorefrontSlideVersion } from './application/use-cases/restore-slide-version.use-case';
import { UpdateStorefrontSlideDraft } from './application/use-cases/update-slide-draft.use-case';
import { ViewStorefrontSlide } from './application/use-cases/view-slide.use-case';
import { ViewHandPickedProducts } from './application/use-cases/view-hand-picked-products.use-case';
import { ViewHandPickedProductsSystem } from './application/use-cases/view-hand-picked-products-system.use-case';
import { ViewLiveShowcases } from './application/use-cases/view-live-showcases.use-case';
import { DescribeCampaignPages } from './application/use-cases/describe-campaign-pages.use-case';
import { DescribeCampaignPopups } from './application/use-cases/describe-campaign-popups.use-case';
import { DescribeCampaignShowcases } from './application/use-cases/describe-campaign-showcases.use-case';
import { DescribeCampaignSlides } from './application/use-cases/describe-campaign-slides.use-case';
import { ListStorefrontSlideChoices } from './application/use-cases/list-slide-choices.use-case';
import { ViewLivePopup } from './application/use-cases/view-live-popup.use-case';
import { ViewLiveSlides } from './application/use-cases/view-live-slides.use-case';
import { ViewLiveShowcasesSystem } from './application/use-cases/view-live-showcases-system.use-case';
import { LiveShowcasesToCheck } from './application/use-cases/live-showcases-to-check.use-case';
import { RecordShowcaseHealth } from './application/use-cases/record-showcase-health.use-case';
import { ViewLegalPageVersionSystem } from './application/use-cases/view-legal-page-version-system.use-case';
import { ViewLegalPageVersion } from './application/use-cases/view-legal-page-version.use-case';
import { ViewServedPlacements } from './application/use-cases/view-served-placements.use-case';
import { ViewStorefrontSlideOrder } from './application/use-cases/view-slide-order.use-case';
import { ApproveStorefrontPopup } from './application/use-cases/approve-popup.use-case';
import { ArchiveStorefrontPopup } from './application/use-cases/archive-popup.use-case';
import { CreateStorefrontPopup } from './application/use-cases/create-popup.use-case';
import { CountStorefrontPageRows } from './application/use-cases/count-page-rows.use-case';
import { ExportStorefrontPageRows } from './application/use-cases/export-page-rows.use-case';
import { ListStorefrontPageRows } from './application/use-cases/list-page-rows.use-case';
import { CountStorefrontPopups } from './application/use-cases/count-popups.use-case';
import { DuplicateStorefrontPopup } from './application/use-cases/duplicate-popup.use-case';
import { RestoreStorefrontPopupVersion } from './application/use-cases/restore-popup-version.use-case';
import { ExportStorefrontPopups } from './application/use-cases/export-popups.use-case';
import { ExportStorefrontShowcases } from './application/use-cases/export-showcases.use-case';
import { ListStorefrontPopupOffers } from './application/use-cases/list-popup-offers.use-case';
import { ViewStorefrontPopupOverlaps } from './application/use-cases/view-popup-overlaps.use-case';
import { ExportStorefrontSliders } from './application/use-cases/export-sliders.use-case';
import { ListStorefrontSliderPage } from './application/use-cases/list-slider-page.use-case';
import { CountStorefrontSliders } from './application/use-cases/count-sliders.use-case';
import { ViewStorefrontSliderSchedule } from './application/use-cases/view-slider-schedule.use-case';
import { ListStorefrontPopups } from './application/use-cases/list-popups.use-case';
import { PauseStorefrontPopup } from './application/use-cases/pause-popup.use-case';
import { ResumeStorefrontPopup } from './application/use-cases/resume-popup.use-case';
import { SubmitStorefrontPopup } from './application/use-cases/submit-popup.use-case';
import { UpdateStorefrontPopupDraft } from './application/use-cases/update-popup-draft.use-case';
import { ViewStorefrontPopupCalendar } from './application/use-cases/view-popup-calendar.use-case';
import { ViewStorefrontPopup } from './application/use-cases/view-popup.use-case';
import { ViewPublishedStorefrontPopup } from './application/use-cases/view-published-popup.use-case';
import { POPUP_REPOSITORY } from './application/ports/popup.repository';
import { SHOWCASE_REPOSITORY } from './application/ports/showcase.repository';
import { SHOWCASE_CLAIM_TERMS } from './application/ports/showcase-claim-terms';
import { ArchiveStorefrontShowcase } from './application/use-cases/archive-showcase.use-case';
import { ChangeStorefrontShowcaseWindow } from './application/use-cases/change-showcase-window.use-case';
import { CountStorefrontShowcases } from './application/use-cases/count-showcases.use-case';
import { CreateStorefrontShowcase } from './application/use-cases/create-showcase.use-case';
import { DuplicateStorefrontShowcase } from './application/use-cases/duplicate-showcase.use-case';
import { ListStorefrontShowcases } from './application/use-cases/list-showcases.use-case';
import { PauseStorefrontShowcase } from './application/use-cases/pause-showcase.use-case';
import { PublishStorefrontShowcase } from './application/use-cases/publish-showcase.use-case';
import { ResumeStorefrontShowcase } from './application/use-cases/resume-showcase.use-case';
import { UpdateStorefrontShowcaseDraft } from './application/use-cases/update-showcase-draft.use-case';
import { ViewStorefrontShowcase } from './application/use-cases/view-showcase.use-case';
import { AdminShowcaseController } from './presentation/admin-showcase.controller';
import { AdminPopupController } from './presentation/admin-popup.controller';
import { STOREFRONT_CAMPAIGN_FACADE, STOREFRONT_FACADE, STOREFRONT_PERMISSIONS } from './contracts';
import { STOREFRONT_AUDIT_ACTIONS } from './domain/audit';
import { storefrontProviders } from './infrastructure/storefront-providers';
import { AdminSlideController } from './presentation/admin-slide.controller';
import { AdminStorefrontController } from './presentation/admin-storefront.controller';
import { AdminPagePreviewController } from './presentation/admin-page-preview.controller';
import { AdminSliderPagePreviewController } from './presentation/admin-slider-page-preview.controller';
import { pagePreviewProviders } from './infrastructure/page-preview-providers';
import { popupPreviewProviders } from './infrastructure/popup-preview-providers';
import { PurgeExpiredStorefrontPopupPreviews } from './application/use-cases/purge-expired-popup-previews.use-case';
import { RedeemStorefrontPagePreview } from './application/use-cases/redeem-page-preview.use-case';
import { PublicSlideImageController } from './presentation/public-slide-image.controller';
import {
  AdminPopupPreviewController,
  PublicPopupPreviewController,
} from './presentation/popup-preview.controller';
import { PublicStorefrontController } from './presentation/public-storefront.controller';
import { StorefrontCampaignFacadeImplementation } from './presentation/storefront-campaign.facade';
import { StorefrontFacadeImplementation } from './presentation/storefront.facade';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: StorefrontDependencies) => U;

const PORTS: readonly [keyof StorefrontDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['pages', PAGE_REPOSITORY],
  ['schedules', PAGE_SCHEDULE_REPOSITORY],
  ['layouts', PAGE_LAYOUT_REPOSITORY],
  ['slides', SLIDE_REPOSITORY],
  ['popups', POPUP_REPOSITORY],
  ['showcases', SHOWCASE_REPOSITORY],
  ['sliders', SLIDER_STORE],
  ['planPrograms', PLAN_PROGRAMS],
  ['siteTargets', SITE_TARGETS],
  ['brands', BRAND_TARGETS],
  ['claimTerms', SHOWCASE_CLAIM_TERMS],
  ['targets', SLIDE_TARGETS],
  ['areas', SERVICE_AREA_READER],
  ['offers', POPUP_OFFERS],
  ['campaignDisplay', CAMPAIGN_DISPLAY],
  ['siteOffers', SITE_OFFERS],
  ['terms', POPUP_TERMS],
  ['links', LINK_TARGETS],
  ['blockedWords', SITE_BLOCKED_WORDS],
  ['slideImages', SLIDE_IMAGE_STORE],
  ['imageProcessor', SLIDE_IMAGE_PROCESSOR],
  ['objectStore', OBJECT_STORE],
  ['audit', AUDIT_WRITER],
  ['stepUp', STEP_UP_CONSUMER],
  ['outbox', OUTBOX_WRITER],
  ['pageTranslations', PAGE_TRANSLATIONS],
  ['pageSeeds', PAGE_SEEDS],
  ['zones', MARKET_ZONES],
  ['guestSignUpForms', GUEST_SIGN_UP_FORMS],
  ['actors', CHANGE_ACTOR_SOURCE],
  ['siteMenus', SITE_MENU_STORE],
  ['openMenus', SITE_MENUS_OPEN],
  ['popupStats', POPUP_STATS],
  ['menuTargets', MENU_TARGETS],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

const SEO_PORTS: readonly [keyof SeoDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
  ['seoSettings', SEO_SETTINGS_REPOSITORY],
  ['seoEnvironment', SEO_ENVIRONMENT],
  ['trail', CHANGE_TRAIL],
  ['outbox', OUTBOX_WRITER],
  ['stepUp', STEP_UP_CONSUMER],
  ['seoManageProbe', SEO_MANAGE_PROBE],
];

const LOOK_PORTS: readonly [keyof AppearanceLookDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
  ['appearanceLooks', APPEARANCE_LOOK_STORE],
  ['contentLanguages', CONTENT_LANGUAGES],
  ['locales', MARKET_LOCALES],
];

/** The appearance look use cases share their own dependency object (Appearance tab). */
function appearanceLookUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: AppearanceLookDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...LOOK_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          LOOK_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as AppearanceLookDependencies,
      ),
  };
}

const FOOTER_PORTS: readonly [keyof FooterDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
  ['pages', PAGE_REPOSITORY],
  ['planPrograms', PLAN_PROGRAMS],
  ['links', LINK_TARGETS],
  ['blockedWords', SITE_BLOCKED_WORDS],
  ['outbox', OUTBOX_WRITER],
  ['pageTranslations', PAGE_TRANSLATIONS],
  ['footers', FOOTER_STORE],
  ['footerDefaults', FOOTER_DEFAULTS],
];

/** The footer use cases share their own dependency object (CMS › Footer). */
function footerUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: FooterDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...FOOTER_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          FOOTER_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as FooterDependencies,
      ),
  };
}

const POPUP_SETTINGS_PORTS: readonly [keyof PopupSettingsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
  ['popupSettings', POPUP_SETTINGS_STORE],
];

/** The popup settings use cases share their own dependency object (Popups › Settings). */
function popupSettingsUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: PopupSettingsDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...POPUP_SETTINGS_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          POPUP_SETTINGS_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PopupSettingsDependencies,
      ),
  };
}

/** The buyer's read of the popups also needs the popup settings, so it has its own provider. */
const publishedPopupProvider: FactoryProvider<ViewPublishedStorefrontPopup> = {
  provide: ViewPublishedStorefrontPopup,
  inject: [USE_CASE_GATE, POPUP_SETTINGS_STORE, ...PORTS.map(([, token]) => token)],
  useFactory: (gate: UseCaseGate, popupSettings: unknown, ...values: unknown[]) =>
    new ViewPublishedStorefrontPopup(gate, {
      ...Object.fromEntries(PORTS.map(([name], index) => [name, values[index]])),
      popupSettings,
    } as unknown as PublishedPopupDependencies),
};

const SEARCH_SETTINGS_PORTS: readonly [keyof SearchSettingsDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
  ['blockedWords', SITE_BLOCKED_WORDS],
  ['searchSettings', SEARCH_SETTINGS_STORE],
  ['menuTargets', MENU_TARGETS],
];

/** The site search settings use cases share their own dependency object (Settings › Site search). */
function searchSettingsUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: SearchSettingsDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...SEARCH_SETTINGS_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          SEARCH_SETTINGS_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as SearchSettingsDependencies,
      ),
  };
}

const MEGA_MENU_PORTS: readonly [keyof MegaMenuDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
  ['ids', ID_GENERATOR],
  ['pages', PAGE_REPOSITORY],
  ['planPrograms', PLAN_PROGRAMS],
  ['slideImages', SLIDE_IMAGE_STORE],
  ['blockedWords', SITE_BLOCKED_WORDS],
  ['actors', CHANGE_ACTOR_SOURCE],
  ['menus', MEGA_MENU_STORE],
  ['menuSettings', MEGA_MENU_SETTINGS_STORE],
  ['menuTargets', MENU_TARGETS],
  ['outbox', OUTBOX_WRITER],
];

/** The mega menu use cases share their own dependency object (CMS › Mega menus). */
function megaMenuUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: MegaMenuDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...MEGA_MENU_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          MEGA_MENU_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as MegaMenuDependencies,
      ),
  };
}

const SITE_MENU_PORTS: readonly [keyof SiteMenuDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
  ['pages', PAGE_REPOSITORY],
  ['planPrograms', PLAN_PROGRAMS],
  ['blockedWords', SITE_BLOCKED_WORDS],
  ['actors', CHANGE_ACTOR_SOURCE],
  ['siteMenus', SITE_MENU_STORE],
  ['menuTargets', MENU_TARGETS],
  ['openMenus', SITE_MENUS_OPEN],
  ['outbox', OUTBOX_WRITER],
];

/** The use cases of the left menu and the Browse menu share their own dependency object. */
function siteMenuUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: SiteMenuDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...SITE_MENU_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          SITE_MENU_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as SiteMenuDependencies,
      ),
  };
}

const PUBLIC_SITE_MENU_PORTS: readonly [keyof PublicSiteMenuDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['clock', CLOCK],
  ['pages', PAGE_REPOSITORY],
  ['planPrograms', PLAN_PROGRAMS],
  ['pageTranslations', PAGE_TRANSLATIONS],
  ['siteMenus', SITE_MENU_STORE],
  ['siteTargets', SITE_TARGETS],
];

/** The public read of the left menu and the Browse menu and the translation of their texts. */
function publicSiteMenuUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: PublicSiteMenuDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PUBLIC_SITE_MENU_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PUBLIC_SITE_MENU_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PublicSiteMenuDependencies,
      ),
  };
}

const PUBLIC_MEGA_MENU_PORTS: readonly [keyof PublicMegaMenuDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['clock', CLOCK],
  ['pages', PAGE_REPOSITORY],
  ['planPrograms', PLAN_PROGRAMS],
  ['slideImages', SLIDE_IMAGE_STORE],
  ['pageTranslations', PAGE_TRANSLATIONS],
  ['menus', MEGA_MENU_STORE],
  ['menuSettings', MEGA_MENU_SETTINGS_STORE],
  ['siteTargets', SITE_TARGETS],
];

/** The public read of the mega menus and the translation of their texts. */
function publicMegaMenuUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: PublicMegaMenuDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PUBLIC_MEGA_MENU_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PUBLIC_MEGA_MENU_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PublicMegaMenuDependencies,
      ),
  };
}

const SLIDER_PORTS: readonly [keyof SliderDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
  ['ids', ID_GENERATOR],
  ['pages', PAGE_REPOSITORY],
  ['planPrograms', PLAN_PROGRAMS],
  ['slideImages', SLIDE_IMAGE_STORE],
  ['blockedWords', SITE_BLOCKED_WORDS],
  ['actors', CHANGE_ACTOR_SOURCE],
  ['links', LINK_TARGETS],
  ['claimTerms', SHOWCASE_CLAIM_TERMS],
  ['sliders', SLIDER_STORE],
  ['menuTargets', MENU_TARGETS],
  ['brands', BRAND_TARGETS],
  ['outbox', OUTBOX_WRITER],
  ['pageTranslations', PAGE_TRANSLATIONS],
  ['siteOffers', SITE_OFFERS],
  ['siteTargets', SITE_TARGETS],
  ['zones', MARKET_ZONES],
];

const BRAND_REFERENCE_PORTS: readonly [keyof BrandReferenceDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
  ['ids', ID_GENERATOR],
  ['outbox', OUTBOX_WRITER],
  ['sliders', SLIDER_STORE],
  ['showcases', SHOWCASE_REPOSITORY],
  ['menuSettings', MEGA_MENU_SETTINGS_STORE],
  ['brandReferences', BRAND_REFERENCE_STORE],
];

/** The use cases that follow catalog's brand merges share their own dependency object (PR 2.2). */
function brandReferenceUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: BrandReferenceDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...BRAND_REFERENCE_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          BRAND_REFERENCE_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as BrandReferenceDependencies,
      ),
  };
}

/** Storefront's answer in catalog's registry: catalog cannot import storefront (a module cycle). */
const BRAND_CONTENT_USES_REGISTRATION = Symbol('STOREFRONT_BRAND_CONTENT_USES_REGISTRATION');

/** The published legal pages in legal's registry: legal cannot import storefront (a module cycle). */
const LEGAL_PAGE_VERSIONS_REGISTRATION = Symbol('STOREFRONT_LEGAL_PAGE_VERSIONS_REGISTRATION');

/** The slider use cases share their own dependency object (CMS › Sliders). */
function sliderUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: SliderDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...SLIDER_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          SLIDER_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as SliderDependencies,
      ),
  };
}

const LOGO_PORTS: readonly [keyof SiteLogoDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
  ['ids', ID_GENERATOR],
  ['objectStore', OBJECT_STORE],
  ['siteLogos', SITE_LOGO_STORE],
  ['logoProcessor', SITE_LOGO_PROCESSOR],
];

/** The site logo use cases share their own dependency object (storefront settings, Logo tab). */
function siteLogoUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: SiteLogoDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...LOGO_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          LOGO_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as SiteLogoDependencies,
      ),
  };
}

const SEO_IMAGE_PORTS: readonly [keyof SeoImageDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['audit', AUDIT_WRITER],
  ['clock', CLOCK],
  ['ids', ID_GENERATOR],
  ['objectStore', OBJECT_STORE],
  ['seoImages', SEO_IMAGE_STORE],
  ['seoImageProcessor', SEO_IMAGE_PROCESSOR],
];

/** The SEO tab picture use cases share their own dependency object (SEO tab, phase 1). */
function seoImageUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: SeoImageDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...SEO_IMAGE_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          SEO_IMAGE_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as SeoImageDependencies,
      ),
  };
}

/** The SEO settings use cases share their own dependency object (package S1). */
function seoUseCaseProvider<U>(
  type: new (gate: UseCaseGate, deps: SeoDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...SEO_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          SEO_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as SeoDependencies,
      ),
  };
}

/** Every storefront use case shares one dependency object, built from the same ports. */
function useCaseProvider<U>(type: UseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as StorefrontDependencies,
      ),
  };
}

/** The pages export also needs the writer of the XLSX file, so it has its own provider. */
const exportPageRowsProvider: FactoryProvider<ExportStorefrontPageRows> = {
  provide: ExportStorefrontPageRows,
  inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token), SHEET_WRITER],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new ExportStorefrontPageRows(gate, {
      ...(Object.fromEntries(
        PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as StorefrontDependencies),
      sheetWriter: values[PORTS.length] as SheetWriter,
    }),
};

/** The popups export also needs the writer of the XLSX file, so it has its own provider. */
const exportPopupsProvider: FactoryProvider<ExportStorefrontPopups> = {
  provide: ExportStorefrontPopups,
  inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token), SHEET_WRITER],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new ExportStorefrontPopups(gate, {
      ...(Object.fromEntries(
        PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as StorefrontDependencies),
      sheetWriter: values[PORTS.length] as SheetWriter,
    }),
};

/** The sliders export also needs the writer of the XLSX file, so it has its own provider. */
const exportSlidersProvider: FactoryProvider<ExportStorefrontSliders> = {
  provide: ExportStorefrontSliders,
  inject: [USE_CASE_GATE, ...SLIDER_PORTS.map(([, token]) => token), SHEET_WRITER],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new ExportStorefrontSliders(gate, {
      ...(Object.fromEntries(
        SLIDER_PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as SliderDependencies),
      sheetWriter: values[SLIDER_PORTS.length] as SheetWriter,
    }),
};

/** The showcase export also needs the writer of the XLSX file, so it has its own provider. */
const exportShowcasesProvider: FactoryProvider<ExportStorefrontShowcases> = {
  provide: ExportStorefrontShowcases,
  inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token), SHEET_WRITER],
  useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
    new ExportStorefrontShowcases(gate, {
      ...(Object.fromEntries(
        PORTS.map(([name], index) => [name, values[index]]),
      ) as unknown as StorefrontDependencies),
      sheetWriter: values[PORTS.length] as SheetWriter,
    }),
};

/**
 * Storefront: the content of the buyer site (content-management analysis, option 2; john 17 Oct).
 * Page templates, their slots and the closed module catalogue are code; admins fill the slots of
 * system pages (home, offers, cart, ...) and of landing pages they create from a template, as a
 * draft that buyers see only once a platform admin publishes it. The site menus (left menu, Browse
 * menu) have their own documents and versions, published with their own key.
 * Buyers read the published layouts with no session; product, category and seller data come from
 * their own modules' routes.
 */
@Module({
  imports: [
    CatalogModule,
    CertificationModule,
    SellersModule,
    IdentityModule,
    ListsModule,
    LanguagesModule,
    LegalModule,
    MembershipsModule,
  ],
  controllers: [
    AdminStorefrontController,
    AdminPagePreviewController,
    AdminSliderPagePreviewController,
    AdminPageLayoutController,
    AdminSlideController,
    AdminPopupController,
    AdminPopupPreviewController,
    AdminPopupSettingsController,
    AdminShowcaseController,
    AdminSlideImageController,
    AdminSiteLogoController,
    AdminAppearanceLookController,
    AdminSearchSettingsController,
    AdminFooterController,
    AdminSiteMenuController,
    AdminMegaMenuController,
    AdminMegaMenuSettingsController,
    PublicMegaMenuController,
    PublicSiteMenusController,
    AdminSliderController,
    PublicSearchSettingsController,
    PublicFooterController,
    PublicSiteLogoController,
    PublicSiteLogoImageController,
    PublicStorefrontController,
    PublicPopupPreviewController,
    PublicSlideImageController,
    AdminSeoController,
    AdminSeoImageController,
    PublicSeoController,
    PublicSeoImageController,
  ],
  providers: [
    { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
    PersistenceModule.auditWriterFor('storefront'),
    registerAuditActions('storefront', STOREFRONT_AUDIT_ACTIONS),
    registerLists('storefront', STOREFRONT_LISTS),
    registerPermissions('storefront', STOREFRONT_PERMISSIONS),
    registerStepUpActions('storefront', STOREFRONT_STEP_UP_ACTIONS),
    registerEvents('storefront', STOREFRONT_EVENTS),
    PersistenceModule.outboxWriterFor('storefront'),
    PersistenceModule.auditTrailReaderFor('storefront'),
    changeTrailProvider(),
    {
      provide: CHANGE_ACTOR_SOURCE,
      inject: [IDENTITY_FACADE],
      useFactory: changeActorSourceOf,
    },
    {
      provide: CheckStorefrontSeoManage,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new CheckStorefrontSeoManage(gate),
    },
    {
      provide: SEO_MANAGE_PROBE,
      inject: [CheckStorefrontSeoManage],
      useFactory: (probe: CheckStorefrontSeoManage): SeoManageProbe => probe,
    },
    ...storefrontProviders,
    ...pagePreviewProviders(PORTS),
    ...popupPreviewProviders(PORTS),
    registerJobsFrom(
      'storefront',
      [PurgeExpiredStorefrontPopupPreviews],
      (purge: PurgeExpiredStorefrontPopupPreviews) => [purgeExpiredPopupPreviewsJob(purge)],
    ),
    ...[
      AddStorefrontModule,
      ArchiveStorefrontPage,
      DeleteStorefrontPage,
      CreateStorefrontPage,
      ListStorefrontPageLayouts,
      SaveStorefrontPageLayout,
      DeleteStorefrontPageLayout,
      ListStorefrontPages,
      ListStorefrontPlanPrograms,
      PublishStorefrontPage,
      PublishStorefrontPageWithShowcases,
      ScheduleStorefrontPage,
      ScheduleStorefrontPageWithShowcases,
      CancelStorefrontPageSchedule,
      RunStorefrontPageSchedules,
      MoveStorefrontSlidesToSliders,
      RemoveStorefrontModule,
      ReorderStorefrontModules,
      SetStorefrontPageLayout,
      NameStorefrontPageVersion,
      DiscardStorefrontPageDraft,
      RestoreStorefrontPageVersion,
      UpdateStorefrontModule,
      UpdateStorefrontPageSettings,
      ViewStorefrontCatalogue,
      ViewStorefrontPage,
      ViewPublishedLandingPage,
      ViewPublishedStorefrontPage,
      SyncInfoPageTexts,
      SyncPopupTexts,
      SyncShowcaseTexts,
      ViewPublishedStorefrontSlides,
      ArchiveStorefrontSlide,
      CreateStorefrontSlide,
      ListStorefrontSlides,
      PrepareStorefrontSlideCopy,
      RestoreStorefrontSlideVersion,
      UpdateStorefrontSlideDraft,
      ViewStorefrontSlide,
      ViewStorefrontSlideOrder,
      ApproveStorefrontSlide,
      PauseStorefrontSlide,
      ResumeStorefrontSlide,
      ReorderStorefrontSlides,
      SubmitStorefrontSlide,
      ViewLegalPageVersion,
      ViewLegalPageVersionSystem,
      ViewServedPlacements,
      ViewLiveShowcases,
      ViewLiveShowcasesSystem,
      ViewHandPickedProducts,
      ViewHandPickedProductsSystem,
      ViewLiveSlides,
      ViewLivePopup,
      DescribeCampaignPages,
      DescribeCampaignPopups,
      DescribeCampaignShowcases,
      DescribeCampaignSlides,
      ListStorefrontSlideChoices,
      LiveShowcasesToCheck,
      RecordShowcaseHealth,
      ListStorefrontSlideImages,
      UploadStorefrontSlideImage,
      ViewStorefrontSlideImage,
      ApproveStorefrontPopup,
      ArchiveStorefrontPopup,
      CountStorefrontPageRows,
      ListStorefrontPageRows,
      CountStorefrontPopups,
      CreateStorefrontPopup,
      DuplicateStorefrontPopup,
      RestoreStorefrontPopupVersion,
      ListStorefrontPopupOffers,
      ViewStorefrontPopupOverlaps,
      ListStorefrontPopups,
      ViewStorefrontPopupCalendar,
      PauseStorefrontPopup,
      ResumeStorefrontPopup,
      SubmitStorefrontPopup,
      UpdateStorefrontPopupDraft,
      ViewStorefrontPopup,
      ArchiveStorefrontShowcase,
      ChangeStorefrontShowcaseWindow,
      CountStorefrontShowcases,
      CreateStorefrontShowcase,
      DuplicateStorefrontShowcase,
      ListStorefrontShowcases,
      PauseStorefrontShowcase,
      PublishStorefrontShowcase,
      ResumeStorefrontShowcase,
      UpdateStorefrontShowcaseDraft,
      ViewStorefrontShowcase,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    registerJobsFrom(
      'storefront',
      [RunStorefrontPageSchedules, MoveStorefrontSlidesToSliders],
      (run: RunStorefrontPageSchedules, move: MoveStorefrontSlidesToSliders) => [
        runPageSchedulesJob(run),
        moveSlidesToSlidersJob(move),
      ],
    ),
    registerSubscriptionsFrom('storefront', [SyncInfoPageTexts], (sync: SyncInfoPageTexts) =>
      infoPageTextsSubscriptions(sync),
    ),
    registerSubscriptionsFrom('storefront', [SyncPopupTexts], (sync: SyncPopupTexts) =>
      popupTextsSubscriptions(sync),
    ),
    registerSubscriptionsFrom('storefront', [SyncShowcaseTexts], (sync: SyncShowcaseTexts) =>
      showcaseTextsSubscriptions(sync),
    ),
    exportPageRowsProvider,
    exportPopupsProvider,
    publishedPopupProvider,
    ...[
      ViewStorefrontPopupSettings,
      SaveStorefrontPopupSettings,
      TurnStorefrontPopupsOn,
      TurnStorefrontPopupsOff,
    ].map((type) =>
      popupSettingsUseCaseProvider(
        type as new (gate: UseCaseGate, deps: PopupSettingsDependencies) => unknown,
      ),
    ),
    exportShowcasesProvider,
    exportSlidersProvider,
    ...[
      ViewStorefrontSearchSettings,
      SaveStorefrontSearchSettings,
      ViewPublicStorefrontSearchSettings,
    ].map((type) =>
      searchSettingsUseCaseProvider(
        type as new (gate: UseCaseGate, deps: SearchSettingsDependencies) => unknown,
      ),
    ),
    ...[
      ViewStorefrontFooter,
      SaveStorefrontFooterDraft,
      PublishStorefrontFooter,
      RestoreStorefrontFooterVersion,
      ViewPublicStorefrontFooter,
      SyncStorefrontFooterTexts,
    ].map((type) =>
      footerUseCaseProvider(type as new (gate: UseCaseGate, deps: FooterDependencies) => unknown),
    ),
    registerSubscriptionsFrom(
      'storefront',
      [SyncStorefrontFooterTexts],
      (sync: SyncStorefrontFooterTexts) => footerTextsSubscriptions(sync),
    ),
    registerJobsFrom(
      'storefront',
      [SyncStorefrontFooterTexts],
      (sync: SyncStorefrontFooterTexts) => [syncFooterTextsJob(sync)],
    ),
    ...[
      ListStorefrontSiteMenus,
      ViewStorefrontSiteMenu,
      SaveStorefrontSiteMenuDraft,
      PublishStorefrontSiteMenu,
      RestoreStorefrontSiteMenuVersion,
      ListStorefrontSiteMenuLinkPages,
    ].map((type) =>
      siteMenuUseCaseProvider(
        type as new (gate: UseCaseGate, deps: SiteMenuDependencies) => unknown,
      ),
    ),
    ...[
      ListStorefrontMegaMenus,
      ViewStorefrontMegaMenu,
      CreateStorefrontMegaMenu,
      SaveStorefrontMegaMenuDraft,
      RenameStorefrontMegaMenu,
      PublishStorefrontMegaMenu,
      RestoreStorefrontMegaMenuVersion,
      ArchiveStorefrontMegaMenu,
      ListStorefrontLinkPages,
      ViewStorefrontMegaMenuSettings,
      SaveStorefrontMegaMenuSettings,
      ListStorefrontMegaMenuPages,
      SaveStorefrontMegaMenuPages,
    ].map((type) =>
      megaMenuUseCaseProvider(
        type as new (gate: UseCaseGate, deps: MegaMenuDependencies) => unknown,
      ),
    ),
    publicSiteMenuUseCaseProvider(ViewPublicStorefrontSiteMenus),
    publicSiteMenuUseCaseProvider(SyncStorefrontSiteMenuTexts),
    registerSubscriptionsFrom(
      'storefront',
      [SyncStorefrontSiteMenuTexts],
      (sync: SyncStorefrontSiteMenuTexts) => siteMenuTextsSubscriptions(sync),
    ),
    publicMegaMenuUseCaseProvider(ViewPublicStorefrontMegaMenu),
    publicMegaMenuUseCaseProvider(SyncStorefrontMegaMenuTexts),
    registerSubscriptionsFrom(
      'storefront',
      [SyncStorefrontMegaMenuTexts],
      (sync: SyncStorefrontMegaMenuTexts) => megaMenuTextsSubscriptions(sync),
    ),
    ...[
      ListStorefrontSliders,
      ViewStorefrontSlider,
      CreateStorefrontSlider,
      SaveStorefrontSliderDraft,
      SubmitStorefrontSlider,
      RenameStorefrontSlider,
      RestoreStorefrontSliderVersion,
      ArchiveStorefrontSlider,
      PublishStorefrontSlider,
      PauseStorefrontSlider,
      ResumeStorefrontSlider,
      TurnStorefrontSlideOff,
      TurnStorefrontSlideOn,
      SyncStorefrontSliderTexts,
      CheckStorefrontSliderHealth,
      ListStorefrontSliderPage,
      CountStorefrontSliders,
      ViewStorefrontSliderSchedule,
    ].map((type) =>
      sliderUseCaseProvider(type as new (gate: UseCaseGate, deps: SliderDependencies) => unknown),
    ),
    registerSubscriptionsFrom(
      'storefront',
      [SyncStorefrontSliderTexts],
      (sync: SyncStorefrontSliderTexts) => sliderTextsSubscriptions(sync),
    ),
    brandReferenceUseCaseProvider(MoveStorefrontBrandReferences),
    registerSubscriptionsFrom(
      'storefront',
      [MoveStorefrontBrandReferences],
      (move: MoveStorefrontBrandReferences) => brandMergeSubscriptions(move),
    ),
    ...[CheckStorefrontSliderRead, CheckStorefrontShowcaseRead].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new type(gate),
    })),
    {
      provide: ViewBrandContentUses,
      inject: [
        USE_CASE_GATE,
        CheckStorefrontSliderRead,
        CheckStorefrontShowcaseRead,
        UNIT_OF_WORK,
        SLIDER_STORE,
        SHOWCASE_REPOSITORY,
        MEGA_MENU_SETTINGS_STORE,
      ],
      useFactory: (
        gate: UseCaseGate,
        sliderRead: CheckStorefrontSliderRead,
        showcaseRead: CheckStorefrontShowcaseRead,
        unitOfWork: BrandReferenceDependencies['unitOfWork'],
        sliders: BrandReferenceDependencies['sliders'],
        showcases: BrandReferenceDependencies['showcases'],
        menuSettings: BrandReferenceDependencies['menuSettings'],
      ) =>
        new ViewBrandContentUses(
          gate,
          { unitOfWork, sliders, showcases, menuSettings },
          { sliders: sliderRead, showcases: showcaseRead },
        ),
    },
    {
      provide: BRAND_CONTENT_USES_REGISTRATION,
      inject: [BRAND_CONTENT_USES, ViewBrandContentUses],
      useFactory: (registry: BrandContentUsesRegistry, view: ViewBrandContentUses) => {
        registry.register({
          usesOf: async (context, input) => {
            const uses = await view.execute(context, input);
            return uses.ok ? uses.value : null;
          },
        });
        return true;
      },
    },
    {
      provide: LEGAL_PAGE_VERSIONS_REGISTRATION,
      inject: [LEGAL_PAGE_VERSIONS, ViewLegalPageVersion, ViewLegalPageVersionSystem],
      useFactory: (
        registry: LegalPageVersionsRegistry,
        view: ViewLegalPageVersion,
        viewAsSystem: ViewLegalPageVersionSystem,
      ) => {
        registry.register({
          publishedVersion: async (context, key) => {
            const reader = context.actor.kind === 'system' ? viewAsSystem : view;
            const version = await reader.execute(context, { key });
            // Not "none is published": legal answers that it cannot say now.
            if (!version.ok) throw new Error(`storefront: ${version.error.code}`);
            return version.value;
          },
          versionReadAt: async (context, key, at) => {
            const version = await viewAsSystem.execute(context, { key, at });
            if (!version.ok) throw new Error(`storefront: ${version.error.code}`);
            return version.value;
          },
        });
        return true;
      },
    },
    registerJobsFrom(
      'storefront',
      [CheckStorefrontSliderHealth],
      (check: CheckStorefrontSliderHealth) => [checkSliderHealthJob(check)],
    ),
    ...[ViewStorefrontLook, SaveStorefrontLook, ViewPublicStorefrontLook].map((type) =>
      appearanceLookUseCaseProvider(
        type as new (gate: UseCaseGate, deps: AppearanceLookDependencies) => unknown,
      ),
    ),
    ...[
      ViewStorefrontLogo,
      SaveStorefrontLogo,
      UploadStorefrontLogoImage,
      ViewPublicStorefrontLogo,
      ViewStorefrontLogoImage,
      ViewStorefrontLogoPicture,
    ].map((type) =>
      siteLogoUseCaseProvider(
        type as new (gate: UseCaseGate, deps: SiteLogoDependencies) => unknown,
      ),
    ),
    ...[
      ViewStorefrontSeoSettings,
      ViewStorefrontSeoSettingsHistory,
      SetStorefrontSeoSettings,
      SetStorefrontProtectedSeoSettings,
      RestoreStorefrontSeoSettings,
      ViewPublicStorefrontSeo,
    ].map((type) =>
      seoUseCaseProvider(type as new (gate: UseCaseGate, deps: SeoDependencies) => unknown),
    ),
    ...[
      UploadStorefrontSeoShareImage,
      UploadStorefrontSiteIcon,
      ChooseStorefrontSiteIcon,
      ViewStorefrontSeoImagePreview,
      ViewStorefrontSiteIcon,
      ViewStorefrontSeoShareImage,
      ViewStorefrontSiteIconFile,
      ViewPublicStorefrontSeoMedia,
    ].map((type) =>
      seoImageUseCaseProvider(
        type as new (gate: UseCaseGate, deps: SeoImageDependencies) => unknown,
      ),
    ),
    {
      provide: STOREFRONT_FACADE,
      inject: [
        ViewServedPlacements,
        ViewLiveShowcases,
        ViewLiveShowcasesSystem,
        ViewHandPickedProducts,
        ViewHandPickedProductsSystem,
        LiveShowcasesToCheck,
        RecordShowcaseHealth,
        RedeemStorefrontPagePreview,
        ViewLiveSlides,
        ViewLivePopup,
      ],
      useFactory: (
        servedPlacements: ViewServedPlacements,
        liveShowcases: ViewLiveShowcases,
        liveShowcasesSystem: ViewLiveShowcasesSystem,
        handPickedProducts: ViewHandPickedProducts,
        handPickedProductsSystem: ViewHandPickedProductsSystem,
        liveShowcasesToCheck: LiveShowcasesToCheck,
        recordShowcaseHealth: RecordShowcaseHealth,
        redeemPagePreview: RedeemStorefrontPagePreview,
        liveSlides: ViewLiveSlides,
        livePopup: ViewLivePopup,
      ) =>
        new StorefrontFacadeImplementation({
          servedPlacements,
          liveShowcases,
          liveShowcasesSystem,
          handPickedProducts,
          handPickedProductsSystem,
          liveShowcasesToCheck,
          recordShowcaseHealth,
          redeemPagePreview,
          liveSlides,
          livePopup,
        }),
    },
    {
      provide: STOREFRONT_CAMPAIGN_FACADE,
      inject: [
        DescribeCampaignPages,
        DescribeCampaignPopups,
        DescribeCampaignSlides,
        DescribeCampaignShowcases,
      ],
      useFactory: (
        PAGE: DescribeCampaignPages,
        POPUP: DescribeCampaignPopups,
        SLIDE: DescribeCampaignSlides,
        SHOWCASE: DescribeCampaignShowcases,
      ) => new StorefrontCampaignFacadeImplementation({ PAGE, POPUP, SLIDE, SHOWCASE }),
    },
  ],
  exports: [
    STOREFRONT_FACADE,
    STOREFRONT_CAMPAIGN_FACADE,
    CAMPAIGN_DISPLAY,
    POPUP_OFFERS,
    SITE_OFFERS,
    POPUP_STATS,
  ],
})
export class StorefrontModule {}
