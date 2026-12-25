// Public contracts of the storefront module (ADR-0008): the permission keys, the audit actions and
// the read-only facade. Other modules may import only what this file exports, through ../index.ts.
export {
  MAX_HAND_PICKED_LISTS,
  STOREFRONT_FACADE,
  type HandPickedProducts,
  type LiveShowcase,
  type LivePopup,
  type LiveSlider,
  type PagePreviewPage,
  type PagePreviewRead,
  type PagePreviewShowcaseNote,
  type PagePreviewSliderNote,
  type ShowcaseHealthReport,
  type StorefrontFacade,
} from './storefront.facade';
// Content shown by campaign dates (marketing plan PR 4.2, part 2): marketing registers its source.
export {
  CAMPAIGN_DISPLAY,
  campaignContentKey,
  type CampaignDisplayRegistry,
  type CampaignDisplaySource,
  type CampaignTime,
} from './campaign-display';
// The site content of a marketing campaign (marketing plan PR 4.2), read by marketing.
export {
  CAMPAIGN_CONTENT_KINDS,
  STOREFRONT_CAMPAIGN_FACADE,
  type CampaignContentFacts,
  type CampaignContentKind,
  type CampaignContentRef,
  type StorefrontCampaignFacade,
} from './storefront-campaign.facade';
// The closed showcase settings (design v5): search builds a showcase's products from them and the
// admin preview parses an unsaved draft with the same schema the save uses.
export {
  isPersonalSource as isPersonalShowcaseSource,
  isRelatedSource as isRelatedShowcaseSource,
  RELATED_SOURCES as RELATED_SHOWCASE_SOURCES,
  MAX_SHOWCASES_PER_PAGE,
  parseConfig as parseShowcaseConfig,
  parseItems as parseShowcaseItems,
  SHOWCASE_CONTENTS,
  textColourOf as showcaseTextColourOf,
  type CardDetail as ShowcaseCardDetail,
  type ProductFilters as ShowcaseProductFilters,
  type BrandSource as ShowcaseBrandSource,
  type CategorySource as ShowcaseCategorySource,
  type ProductSource as ShowcaseProductSource,
  type ShowcaseSource,
  type RankWindow as ShowcaseRankWindow,
  type ShowcaseColour,
  type ShowcaseConfig,
  type ShowcaseContent,
  type ShowcaseItems,
} from '../domain/showcases';
// The Reviewed translations of a showcase's own texts in the buyer's language (showcases phase 2).
export type { ShowcaseTranslatedTexts } from '../domain/showcase-texts';
export { STOREFRONT_AUDIT_ACTIONS } from '../domain/audit';
// The indexing switch changed (SEO settings phase 3): notifications mails the senior admins.
export { StorefrontSeoIndexingChangedV2Event } from '../domain/events';
/** A page's schedule needs an admin (page editor PR 4.1): notifications tells those who publish pages. */
export { StorefrontPageScheduleAlertEvent } from '../domain/events';
export { SCHEDULE_ALERTS as STOREFRONT_PAGE_SCHEDULE_ALERTS } from '../domain/page-schedule';
/** A slider buyers see needs an admin (slider PR 4.2): notifications tells those who edit slides. */
export { StorefrontSliderAlertEvent } from '../domain/events';
export { SLIDER_ALERTS as STOREFRONT_SLIDER_ALERTS } from '../domain/slider-warnings';
export {
  STOREFRONT_APPEARANCE_MANAGE,
  STOREFRONT_APPEARANCE_VIEW,
  STOREFRONT_FOOTER_EDIT,
  STOREFRONT_FOOTER_PUBLISH,
  STOREFRONT_FOOTER_READ,
  STOREFRONT_MEGA_MENU_EDIT,
  STOREFRONT_MEGA_MENU_PUBLISH,
  STOREFRONT_MEGA_MENU_READ,
  STOREFRONT_NAVIGATION_APPROVE,
  STOREFRONT_NAVIGATION_EDIT,
  STOREFRONT_PAGE_ARCHIVE,
  STOREFRONT_PAGE_CREATE,
  STOREFRONT_PAGE_EDIT,
  STOREFRONT_PAGE_LAYOUT_MANAGE,
  STOREFRONT_PAGE_PUBLISH,
  STOREFRONT_PAGE_READ,
  STOREFRONT_PAGE_STATS,
  STOREFRONT_PERMISSIONS,
  STOREFRONT_POPUP_APPROVE,
  STOREFRONT_POPUP_EDIT,
  STOREFRONT_POPUP_PAUSE,
  STOREFRONT_POPUP_READ,
  STOREFRONT_SHOWCASE_EDIT,
  STOREFRONT_SHOWCASE_PAUSE,
  STOREFRONT_SHOWCASE_PUBLISH,
  STOREFRONT_SHOWCASE_READ,
  STOREFRONT_SLIDE_EDIT,
  STOREFRONT_SLIDE_PAUSE,
  STOREFRONT_SLIDE_PUBLISH,
  STOREFRONT_SLIDE_READ,
} from './permissions';
// The offer a popup advertises: storefront asks for it through this port, and promotions (which
// owns offers) registers itself as the source. Promotions cannot be imported by storefront (a module
// cycle through engagement), so promotions imports storefront and registers.
export {
  POPUP_OFFERS,
  type PopupOfferFacts,
  type PopupOffers,
  type PopupOffersRegistry,
  type PromotionPopupOffers,
} from './popup-offers';
export type { PopupOfferRef } from '../domain/popups';
// The numbers of the popups list (popup upgrade PR 3.6): engagement registers as their source.
export {
  POPUP_STATS,
  type PopupSpanCounts,
  type PopupStatsRegistry,
  type PopupStatsSource,
} from './popup-stats';
// The offers buyer-site slides follow (slider PR 1.5): promotions and search register as sources.
export {
  SITE_OFFERS,
  type SiteOfferList,
  type SiteOfferReadOptions,
  type SiteOfferSource,
  type SiteOffersRegistry,
} from './site-offers';
export type {
  SiteOffer,
  SiteOfferAnswer,
  SiteOfferHold,
  SiteOfferLine,
} from '../domain/slider-offers';
export { slideOfferKey, type SlideOfferRef } from '../domain/sliders';
