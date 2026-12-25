import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { MODULE_KEYS } from './modules';
import { SEO_SETTING_CODES } from './seo-settings';
import { POSITION_KEYS, SLIDE_SCOPES } from './slide-positions';
import { POPUP_FORMATS } from './popups';
import { SHOWCASE_CONTENTS, SHOWCASE_LAYOUTS } from './showcases';
import { MAX_REORDER_SLIDES, SLIDE_KINDS } from './slides';
import { LOOK_SECTIONS } from './appearance-look';
import { SEARCH_SETTINGS_SECTIONS } from './search-settings';
import { FOOTER_SECTIONS } from './footer';
import { SITE_MENUS } from './site-menu';
import { MENU_PAGE_KEYS, MENU_PAGE_KINDS } from './mega-menu-pages';
import { LOGO_SLOTS } from './site-logo';
import { LINKED_TYPES, TEMPLATES } from './templates';
import { SCHEDULE_OUTCOMES } from './page-schedule';

// The audited actions of the storefront, registered at boot with
// `registerAuditActions('storefront', STOREFRONT_AUDIT_ACTIONS)`. Ids, enums and whole numbers
// only: no title, slug, text or link of the content is written to the audit.

/** The audit target type of a storefront page (the navigation is the system page `navigation`). */
export const STOREFRONT_PAGE_TARGET = 'storefront.page';

/** The audit target type of a saved page layout. */
export const STOREFRONT_PAGE_LAYOUT_TARGET = 'storefront.page-layout';

const TEMPLATE = auditField.enumOf([...TEMPLATES.keys()] as [string, ...string[]]);
const MODULE = auditField.enumOf(MODULE_KEYS);
const OPERATION = auditField.enumOf([
  'add',
  'update',
  'remove',
  'reorder',
  'restore',
  'replace',
  'layout',
  'name',
  'discard',
] as const);

/** An admin created a dynamic page, or a system page's row was created by its first edit. */
export const StorefrontPageCreated = defineAuditAction({
  action: 'storefront.page.create',
  targetType: STOREFRONT_PAGE_TARGET,
  actors: ['authenticated'],
  after: {
    template: TEMPLATE,
    linkedType: auditField.optional(
      auditField.enumOf(LINKED_TYPES as ['category', 'product', 'seller']),
    ),
    /** Where the page started (page editor PR 3.1): blank, a ready arrangement, a copy, a saved layout. */
    start: auditField.optional(
      auditField.enumOf(['blank', 'arrangement', 'copy', 'saved'] as ['blank', ...string[]]),
    ),
  },
});

/** An admin saved a page's structure as a layout everyone can start a page from (PR 3.1). */
export const StorefrontPageLayoutSaved = defineAuditAction({
  action: 'storefront.page-layout.save',
  targetType: STOREFRONT_PAGE_LAYOUT_TARGET,
  actors: ['authenticated'],
  after: { template: TEMPLATE, moduleCount: auditField.integer() },
});

/** An admin deleted a saved layout. Pages already made from it are not touched. */
export const StorefrontPageLayoutDeleted = defineAuditAction({
  action: 'storefront.page-layout.delete',
  targetType: STOREFRONT_PAGE_LAYOUT_TARGET,
  actors: ['authenticated'],
  before: { template: TEMPLATE },
});

/** An admin changed a page's settings (title, slug, SEO, linked entity, live window). */
export const StorefrontPageUpdated = defineAuditAction({
  action: 'storefront.page.update',
  targetType: STOREFRONT_PAGE_TARGET,
  actors: ['authenticated'],
  after: { slugChanged: auditField.boolean(), windowSet: auditField.boolean() },
});

/** An admin changed a page's draft; `placementCount` is the draft's module count after it. */
export const StorefrontDraftChanged = defineAuditAction({
  action: 'storefront.draft.change',
  targetType: STOREFRONT_PAGE_TARGET,
  actors: ['authenticated'],
  after: {
    operation: OPERATION,
    module: auditField.optional(MODULE),
    versionNo: auditField.integer(),
    placementCount: auditField.integer(),
  },
});

/**
 * A page's draft got its first stored layout of sections and columns (page editor PR 2.1): from
 * then on its modules are arranged by the layout. `sectionCount` is all slots together.
 */
export const StorefrontLayoutConverted = defineAuditAction({
  action: 'storefront.page.layout-convert',
  targetType: STOREFRONT_PAGE_TARGET,
  actors: ['authenticated'],
  after: { versionNo: auditField.integer(), sectionCount: auditField.integer() },
});

/** A platform admin published a page's draft (or approved the navigation draft). */
export const StorefrontPagePublished = defineAuditAction({
  action: 'storefront.page.publish',
  targetType: STOREFRONT_PAGE_TARGET,
  // `system`: a schedule's publish or automatic return, by the worker (page editor PR 4.1).
  actors: ['authenticated', 'system'],
  after: {
    versionNo: auditField.integer(),
    placementCount: auditField.integer(),
    navigation: auditField.boolean(),
  },
});

const SCHEDULE_STEP = auditField.enumOf(['publish', 'return'] as const);

/**
 * A platform admin scheduled a page's draft (page editor PR 4.1): frozen at `versionNo`, published
 * by the worker at its time, with the ticked showcases; `hasReturn`: the version live before goes
 * back up at a set time.
 */
export const StorefrontPageScheduled = defineAuditAction({
  action: 'storefront.page.schedule',
  targetType: STOREFRONT_PAGE_TARGET,
  actors: ['authenticated'],
  after: {
    versionNo: auditField.integer(),
    showcaseCount: auditField.integer(),
    hasReturn: auditField.boolean(),
  },
});

/**
 * A platform admin cancelled a page's schedule: before it published (`step` publish, also when a
 * publish now chose to cancel it, or the page was archived), or its automatic return (`return`).
 */
export const StorefrontPageScheduleCancelled = defineAuditAction({
  action: 'storefront.page.schedule-cancel',
  targetType: STOREFRONT_PAGE_TARGET,
  actors: ['authenticated'],
  after: { step: SCHEDULE_STEP },
});

/**
 * The worker ran a step of a page's schedule: `outcome` says what happened, `late` that it ran
 * more than 15 minutes after its time. A refusal's own code is on the schedule row.
 */
export const StorefrontPageScheduleRan = defineAuditAction({
  action: 'storefront.page.schedule-run',
  targetType: STOREFRONT_PAGE_TARGET,
  actors: ['system'],
  after: {
    step: SCHEDULE_STEP,
    outcome: auditField.enumOf(SCHEDULE_OUTCOMES),
    late: auditField.boolean(),
  },
});

/** A platform admin archived a dynamic page; `redirected` says its URL now sends buyers on. */
export const StorefrontPageArchived = defineAuditAction({
  action: 'storefront.page.archive',
  targetType: STOREFRONT_PAGE_TARGET,
  actors: ['authenticated'],
  after: { redirected: auditField.boolean() },
});

/**
 * A platform admin deleted a landing page that was never published: the page and its draft are
 * gone for good. `archived`: it had been archived first.
 */
export const StorefrontPageDeleted = defineAuditAction({
  action: 'storefront.page.delete',
  targetType: STOREFRONT_PAGE_TARGET,
  actors: ['authenticated'],
  before: {
    template: TEMPLATE,
    linkedType: auditField.optional(
      auditField.enumOf(LINKED_TYPES as ['category', 'product', 'seller']),
    ),
    archived: auditField.boolean(),
  },
});

/** The audit target type of a storefront slide. */
export const STOREFRONT_SLIDE_TARGET = 'storefront.slide';

const SLIDE_KIND = auditField.enumOf(SLIDE_KINDS);
const SLIDE_OPERATION = auditField.enumOf(['update', 'restore'] as const);

/** An editor created a slide (a draft); `placementCount` is its first version's placements. */
export const StorefrontSlideCreated = defineAuditAction({
  action: 'storefront.slide.create',
  targetType: STOREFRONT_SLIDE_TARGET,
  actors: ['authenticated'],
  after: {
    kind: SLIDE_KIND,
    versionNo: auditField.integer(),
    placementCount: auditField.integer(),
  },
});

/** An editor changed a slide's draft, or restored an earlier version into it (a new version). */
export const StorefrontSlideDraftChanged = defineAuditAction({
  action: 'storefront.slide.draft-change',
  targetType: STOREFRONT_SLIDE_TARGET,
  actors: ['authenticated'],
  after: {
    operation: SLIDE_OPERATION,
    versionNo: auditField.integer(),
    placementCount: auditField.integer(),
  },
});

/** An editor sent a slide's draft for approval. */
export const StorefrontSlideSubmitted = defineAuditAction({
  action: 'storefront.slide.submit',
  targetType: STOREFRONT_SLIDE_TARGET,
  actors: ['authenticated'],
  after: { versionNo: auditField.integer() },
});

/** A platform admin approved a slide's draft, so it is live (or scheduled). */
export const StorefrontSlidePublished = defineAuditAction({
  action: 'storefront.slide.publish',
  targetType: STOREFRONT_SLIDE_TARGET,
  actors: ['authenticated'],
  after: {
    versionNo: auditField.integer(),
    placementCount: auditField.integer(),
    /** The approver is the person who saved the version (a one-person approval). */
    selfApproved: auditField.boolean(),
  },
});

/** An editor paused a slide: it stops being served at once, with no approval. */
export const StorefrontSlidePaused = defineAuditAction({
  action: 'storefront.slide.pause',
  targetType: STOREFRONT_SLIDE_TARGET,
  actors: ['authenticated'],
  after: { versionNo: auditField.integer() },
});

/** A platform admin resumed a paused slide. */
export const StorefrontSlideResumed = defineAuditAction({
  action: 'storefront.slide.resume',
  targetType: STOREFRONT_SLIDE_TARGET,
  actors: ['authenticated'],
  after: { versionNo: auditField.integer() },
});

/** An editor archived a slide; `wasApproved` says it had a live version that stopped being served. */
export const StorefrontSlideArchived = defineAuditAction({
  action: 'storefront.slide.archive',
  targetType: STOREFRONT_SLIDE_TARGET,
  actors: ['authenticated'],
  after: { wasApproved: auditField.boolean() },
});

/** The audit target type of a storefront popup. */
export const STOREFRONT_POPUP_TARGET = 'storefront.popup';

const POPUP_FORMAT = auditField.enumOf(POPUP_FORMATS);

/** An editor created a popup (a draft). */
export const StorefrontPopupCreated = defineAuditAction({
  action: 'storefront.popup.create',
  targetType: STOREFRONT_POPUP_TARGET,
  actors: ['authenticated'],
  after: { format: POPUP_FORMAT, versionNo: auditField.integer() },
});

/** An editor changed a popup's draft (a new version). */
export const StorefrontPopupDraftChanged = defineAuditAction({
  action: 'storefront.popup.draft-change',
  targetType: STOREFRONT_POPUP_TARGET,
  actors: ['authenticated'],
  after: { versionNo: auditField.integer() },
});

/** An editor copied a popup, as a new draft; the source is only read. */
export const StorefrontPopupDuplicated = defineAuditAction({
  action: 'storefront.popup.duplicate',
  targetType: STOREFRONT_POPUP_TARGET,
  actors: ['authenticated'],
  after: {
    format: POPUP_FORMAT,
    sourcePopupId: auditField.id(),
    sourceVersionNo: auditField.integer(),
  },
});

/** An editor copied an earlier version into the draft, as a new version. */
export const StorefrontPopupRestored = defineAuditAction({
  action: 'storefront.popup.restore',
  targetType: STOREFRONT_POPUP_TARGET,
  actors: ['authenticated'],
  after: { versionNo: auditField.integer(), fromVersionNo: auditField.integer() },
});

/** An editor sent a popup's draft for approval. */
export const StorefrontPopupSubmitted = defineAuditAction({
  action: 'storefront.popup.submit',
  targetType: STOREFRONT_POPUP_TARGET,
  actors: ['authenticated'],
  after: { versionNo: auditField.integer() },
});

/** A second platform admin approved a popup's draft, so it is live (or scheduled). */
export const StorefrontPopupPublished = defineAuditAction({
  action: 'storefront.popup.publish',
  targetType: STOREFRONT_POPUP_TARGET,
  actors: ['authenticated'],
  after: {
    versionNo: auditField.integer(),
    pageCount: auditField.integer(),
    // The end it was given; it may come from the offer and differ from the draft's.
    // Null: no end date (a sign-up form).
    endsAt: auditField.optional(auditField.instant()),
    endsWithOffer: auditField.boolean(),
  },
});

/** An editor paused a popup: it stops being served at once, with no approval. */
export const StorefrontPopupPaused = defineAuditAction({
  action: 'storefront.popup.pause',
  targetType: STOREFRONT_POPUP_TARGET,
  actors: ['authenticated'],
  after: { versionNo: auditField.integer() },
});

/** A platform admin resumed a paused popup. */
export const StorefrontPopupResumed = defineAuditAction({
  action: 'storefront.popup.resume',
  targetType: STOREFRONT_POPUP_TARGET,
  actors: ['authenticated'],
  after: { versionNo: auditField.integer() },
});

/** An editor archived a popup; `wasApproved` says it had a live version that stopped being served. */
export const StorefrontPopupArchived = defineAuditAction({
  action: 'storefront.popup.archive',
  targetType: STOREFRONT_POPUP_TARGET,
  actors: ['authenticated'],
  after: { wasApproved: auditField.boolean() },
});

/** The audit target type of the popup settings (one set per Market). */
export const STOREFRONT_POPUP_SETTINGS_TARGET = 'storefront.popup-settings';

const POPUP_SETTINGS_VALUES = {
  version: auditField.integer(),
  enabled: auditField.boolean(),
  restDays: auditField.integer(),
  holdWithCart: auditField.boolean(),
};

/** An admin turned the popups of the Market off or on, or changed their rest or cart rule. */
export const StorefrontPopupSettingsChanged = defineAuditAction({
  action: 'storefront.popup-settings.changed',
  targetType: STOREFRONT_POPUP_SETTINGS_TARGET,
  targetId: auditField.enumOf(['popup-settings'] as const),
  actors: ['authenticated'],
  before: POPUP_SETTINGS_VALUES,
  after: POPUP_SETTINGS_VALUES,
});

/** The audit target type of a popup preview link (its own id; the link may show an unsaved form). */
export const STOREFRONT_POPUP_PREVIEW_TARGET = 'storefront.popup-preview';

/**
 * An admin made a one-time preview link of a popup (popup upgrade PR 2.3), of a saved version or of
 * the unsaved form. Neither the token nor any text of the popup is written.
 */
export const StorefrontPopupPreviewStarted = defineAuditAction({
  action: 'storefront.popup.preview',
  targetType: STOREFRONT_POPUP_PREVIEW_TARGET,
  actors: ['authenticated'],
  after: {
    source: auditField.enumOf(['version', 'form'] as const),
    format: POPUP_FORMAT,
    lifetimeSeconds: auditField.integer(),
  },
});

/** The audit target type of a slide library image. */
export const STOREFRONT_SLIDE_IMAGE_TARGET = 'storefront.slide-image';

/** An editor uploaded a slide image; `hasMobile` says a separate mobile picture came with it. */
export const StorefrontSlideImageUploaded = defineAuditAction({
  action: 'storefront.slide-image.upload',
  targetType: STOREFRONT_SLIDE_IMAGE_TARGET,
  actors: ['authenticated'],
  after: { hasMobile: auditField.boolean() },
});

/** The audit target type of an SEO tab image (share picture or site icon). */
export const STOREFRONT_SEO_IMAGE_TARGET = 'storefront.seo-image';

/** An editor uploaded an SEO image; `kind` says whether it is the share picture or a site icon. */
export const StorefrontSeoImageUploaded = defineAuditAction({
  action: 'storefront.seo-image.upload',
  targetType: STOREFRONT_SEO_IMAGE_TARGET,
  actors: ['authenticated'],
  after: { kind: auditField.enumOf(['share', 'icon'] as const) },
});

/** The audit target type of a change of the Market's site icon. */
export const STOREFRONT_SITE_ICON_TARGET = 'storefront.site-icon';

/** An editor set a new site icon, or removed it (then the leaf icon is shown). */
export const StorefrontSiteIconChanged = defineAuditAction({
  action: 'storefront.site-icon.change',
  targetType: STOREFRONT_SITE_ICON_TARGET,
  actors: ['authenticated'],
  after: { removed: auditField.boolean(), imageId: auditField.optional(auditField.id()) },
});

/** The audit target type of the order of the live slides at one position (and scope). */
export const STOREFRONT_SLIDE_ORDER_TARGET = 'storefront.slide-order';

const ORDER_SNAPSHOT = {
  scope: auditField.enumOf(SLIDE_SCOPES),
  /** Empty for the scope `all`. */
  scopeId: auditField.optional(auditField.id()),
  /** The slide ids in the order buyers see them (pinned slides still come first). */
  order: auditField.listOf(auditField.id(), MAX_REORDER_SLIDES),
};

/**
 * An editor saved the order of the live slides at one position and scope; it took effect at
 * once, with no approval. The target is the position key.
 */
export const StorefrontSlideReordered = defineAuditAction({
  action: 'storefront.slide.reorder',
  targetType: STOREFRONT_SLIDE_ORDER_TARGET,
  targetId: auditField.enumOf(POSITION_KEYS as readonly [string, ...string[]]),
  actors: ['authenticated'],
  before: ORDER_SNAPSHOT,
  after: ORDER_SNAPSHOT,
});

/** The audit target type of the SEO settings. */
export const SEO_SETTINGS_TARGET = 'storefront.seo-settings';

const SEO_SNAPSHOT = {
  version: auditField.integer(),
  indexing: auditField.enumOf(['off', 'on'] as const),
};

/**
 * An admin changed the Market's SEO settings, or restored an older version. The row names the
 * versions, the indexing switch and the NAMES of the fields that changed (never a value: the
 * values are in the insert-only `storefront.seo_settings` history, which is part of the audit
 * evidence and is never granted UPDATE or DELETE). A change of a manage field also names the
 * admin step-up proof it spent.
 */
export const StorefrontSeoSettingsChanged = defineAuditAction({
  action: 'storefront.seo-settings.changed',
  targetType: SEO_SETTINGS_TARGET,
  targetId: auditField.enumOf(['seo-settings'] as const),
  actors: ['authenticated'],
  before: SEO_SNAPSHOT,
  after: {
    ...SEO_SNAPSHOT,
    changed: auditField.listOf(auditField.enumOf(SEO_SETTING_CODES), SEO_SETTING_CODES.length),
    restoredFrom: auditField.optional(auditField.integer()),
    stepUpSessionId: auditField.optional(auditField.id()),
    stepUpVerifiedAt: auditField.optional(auditField.instant()),
  },
});

/** The audit target type of the site logo settings (one per Market). */
export const SITE_LOGO_TARGET = 'storefront.site-logo';

/** An admin uploaded a site logo picture for one slot. */
export const StorefrontSiteLogoUploaded = defineAuditAction({
  action: 'storefront.site-logo.upload',
  targetType: 'storefront.site-logo-image',
  actors: ['authenticated'],
  after: { slot: auditField.enumOf(LOGO_SLOTS) },
});

/**
 * An admin saved the site logo settings: who, when and which slots changed (the picture ids and the
 * alt text are in the insert-only `storefront.site_logo_settings` history).
 */
export const StorefrontSiteLogoChanged = defineAuditAction({
  action: 'storefront.site-logo.changed',
  targetType: SITE_LOGO_TARGET,
  targetId: auditField.enumOf(['site-logo'] as const),
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: {
    version: auditField.integer(),
    changed: auditField.listOf(auditField.enumOf(LOGO_SLOTS), LOGO_SLOTS.length),
    altChanged: auditField.boolean(),
  },
});

/** The audit target type of the appearance look (one per Market). */
export const APPEARANCE_LOOK_TARGET = 'storefront.appearance-look';

/**
 * An admin saved the appearance look (palettes, shape, fonts, header): who, when and which sections changed
 * (the values are in the insert-only `storefront.appearance_settings` history).
 */
export const StorefrontAppearanceChanged = defineAuditAction({
  action: 'storefront.appearance.changed',
  targetType: APPEARANCE_LOOK_TARGET,
  targetId: auditField.enumOf(['appearance-look'] as const),
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: {
    version: auditField.integer(),
    changed: auditField.listOf(auditField.enumOf(LOOK_SECTIONS), LOOK_SECTIONS.length),
  },
});

/** The audit target type of the site search settings (one document per Market). */
export const SEARCH_SETTINGS_TARGET = 'storefront.search-settings';

/**
 * An admin saved the site search settings: who, when and which settings changed (the words are in
 * the insert-only `storefront.search_settings_versions` history).
 */
export const StorefrontSearchSettingsChanged = defineAuditAction({
  action: 'storefront.search-settings.changed',
  targetType: SEARCH_SETTINGS_TARGET,
  targetId: auditField.enumOf(['search-settings'] as const),
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: {
    version: auditField.integer(),
    changed: auditField.listOf(
      auditField.enumOf(SEARCH_SETTINGS_SECTIONS),
      SEARCH_SETTINGS_SECTIONS.length,
    ),
  },
});

/** The audit target type of the footer document (one per Market). */
export const FOOTER_TARGET = 'storefront.footer';

const FOOTER_CHANGED = auditField.listOf(
  auditField.enumOf(FOOTER_SECTIONS),
  FOOTER_SECTIONS.length,
);

/**
 * An admin saved the footer draft: who, when and which sections changed (the texts are in the
 * insert-only `storefront.footer_versions` history, never in the audit).
 */
export const StorefrontFooterDraftSaved = defineAuditAction({
  action: 'storefront.footer.draft-saved',
  targetType: FOOTER_TARGET,
  targetId: auditField.enumOf(['footer'] as const),
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: { version: auditField.integer(), changed: FOOTER_CHANGED },
});

/** An admin published the footer draft: buyers see it from now on. `changed`: against the version buyers saw. */
export const StorefrontFooterPublished = defineAuditAction({
  action: 'storefront.footer.published',
  targetType: FOOTER_TARGET,
  targetId: auditField.enumOf(['footer'] as const),
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: { version: auditField.integer(), changed: FOOTER_CHANGED },
});

/** An admin copied an earlier published footer version into the draft (`from`). */
export const StorefrontFooterRestored = defineAuditAction({
  action: 'storefront.footer.restored',
  targetType: FOOTER_TARGET,
  targetId: auditField.enumOf(['footer'] as const),
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: { version: auditField.integer(), from: auditField.integer() },
});

/** The audit target type of the left menu and the Browse menu; the target id names which. */
export const SITE_MENU_TARGET = 'storefront.site-menu';

const SITE_MENU_ID = auditField.enumOf(SITE_MENUS);

/** An editor saved a site menu's draft; the texts are in the insert-only versions, never here. */
export const StorefrontSiteMenuDraftSaved = defineAuditAction({
  action: 'storefront.site-menu.draft-saved',
  targetType: SITE_MENU_TARGET,
  targetId: SITE_MENU_ID,
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: { version: auditField.integer(), entryCount: auditField.integer() },
});

/** An admin published a site menu's draft. `before`: the version published until now (0: none). */
export const StorefrontSiteMenuPublished = defineAuditAction({
  action: 'storefront.site-menu.published',
  targetType: SITE_MENU_TARGET,
  targetId: SITE_MENU_ID,
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: { version: auditField.integer(), entryCount: auditField.integer() },
});

/** An editor copied an earlier published version of a site menu into its draft (`from`). */
export const StorefrontSiteMenuRestored = defineAuditAction({
  action: 'storefront.site-menu.restored',
  targetType: SITE_MENU_TARGET,
  targetId: SITE_MENU_ID,
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: { version: auditField.integer(), from: auditField.integer() },
});

/** The audit target type of a mega menu. */
export const MEGA_MENU_TARGET = 'storefront.mega-menu';

/** An editor created a mega menu (a draft): from nothing, from the category tree or as a copy. */
export const StorefrontMegaMenuCreated = defineAuditAction({
  action: 'storefront.mega-menu.created',
  targetType: MEGA_MENU_TARGET,
  actors: ['authenticated'],
  after: {
    start: auditField.enumOf(['empty', 'categories', 'copy'] as const),
    itemCount: auditField.integer(),
  },
});

/** An editor saved a mega menu's draft; the texts are in the insert-only versions, never here. */
export const StorefrontMegaMenuDraftSaved = defineAuditAction({
  action: 'storefront.mega-menu.draft-saved',
  targetType: MEGA_MENU_TARGET,
  actors: ['authenticated'],
  before: { version: auditField.integer(), itemCount: auditField.integer() },
  after: { version: auditField.integer(), itemCount: auditField.integer() },
});

/** An admin published a mega menu's draft. `before`: the version published until now (0: none). */
export const StorefrontMegaMenuPublished = defineAuditAction({
  action: 'storefront.mega-menu.published',
  targetType: MEGA_MENU_TARGET,
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: { version: auditField.integer(), itemCount: auditField.integer() },
});

/** An admin copied an earlier published version of a mega menu into its draft (`from`). */
export const StorefrontMegaMenuRestored = defineAuditAction({
  action: 'storefront.mega-menu.restored',
  targetType: MEGA_MENU_TARGET,
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: { version: auditField.integer(), from: auditField.integer() },
});

/** An editor renamed a mega menu (the names are not in the audit). */
export const StorefrontMegaMenuRenamed = defineAuditAction({
  action: 'storefront.mega-menu.renamed',
  targetType: MEGA_MENU_TARGET,
  actors: ['authenticated'],
  after: { version: auditField.integer() },
});

/** An admin archived a mega menu; `published` says buyers could see it. */
export const StorefrontMegaMenuArchived = defineAuditAction({
  action: 'storefront.mega-menu.archived',
  targetType: MEGA_MENU_TARGET,
  actors: ['authenticated'],
  before: { version: auditField.integer(), published: auditField.boolean() },
});

/** The audit target type of the mega menu settings (one per Market). */
export const MEGA_MENU_SETTINGS_TARGET = 'storefront.mega-menu-settings';

const MEGA_MENU_SETTINGS_ID = auditField.enumOf(['mega-menu-settings'] as const);
const MEGA_MENU_SETTINGS = {
  version: auditField.integer(),
  enabled: auditField.boolean(),
  defaultMenuId: auditField.optional(auditField.id()),
};

/** An admin switched the mega menu on or off, or chose another default menu. */
export const StorefrontMegaMenuSettingsChanged = defineAuditAction({
  action: 'storefront.mega-menu-settings.changed',
  targetType: MEGA_MENU_SETTINGS_TARGET,
  targetId: MEGA_MENU_SETTINGS_ID,
  actors: ['authenticated'],
  before: MEGA_MENU_SETTINGS,
  after: MEGA_MENU_SETTINGS,
});

const MEGA_MENU_PAGE_CHOICE = {
  /** `default`: the page follows the default menu; `none`: it has no mega menu. */
  shows: auditField.enumOf(['default', 'menu', 'none'] as const),
  menuId: auditField.optional(auditField.id()),
  includeSubcategories: auditField.boolean(),
  includeProducts: auditField.boolean(),
};

/**
 * An admin gave one page or group of pages another menu; one row per page. `pageKey` names a page
 * with a fixed address or a group, `pageId` a landing page, category, seller or brand. Archiving a
 * menu writes a row for each page it releases.
 */
export const StorefrontMegaMenuPageChanged = defineAuditAction({
  action: 'storefront.mega-menu-settings.page-changed',
  targetType: MEGA_MENU_SETTINGS_TARGET,
  targetId: MEGA_MENU_SETTINGS_ID,
  actors: ['authenticated'],
  before: MEGA_MENU_PAGE_CHOICE,
  after: {
    ...MEGA_MENU_PAGE_CHOICE,
    pageKind: auditField.enumOf(MENU_PAGE_KINDS),
    pageKey: auditField.optional(auditField.enumOf(MENU_PAGE_KEYS as [string, ...string[]])),
    pageId: auditField.optional(auditField.id()),
    version: auditField.integer(),
  },
});

/** The audit target type of a slider (CMS › Sliders). The texts are never in the audit. */
export const SLIDER_TARGET = 'storefront.slider';

/** An editor created a slider (a draft): empty, as a copy of another one, or from a Tiles row. */
export const StorefrontSliderCreated = defineAuditAction({
  action: 'storefront.slider.created',
  targetType: SLIDER_TARGET,
  actors: ['authenticated'],
  after: {
    // `file`: from a slider file, such as one saved in another Market (PR 4.2); `tiles`: Convert to
    // slider of a page's Tiles row (PR 2.3).
    start: auditField.enumOf(['empty', 'copy', 'file', 'tiles'] as const),
    slideCount: auditField.integer(),
  },
});

/** An editor saved a slider's draft. */
export const StorefrontSliderDraftSaved = defineAuditAction({
  action: 'storefront.slider.draft-saved',
  targetType: SLIDER_TARGET,
  actors: ['authenticated'],
  before: { version: auditField.integer(), slideCount: auditField.integer() },
  after: { version: auditField.integer(), slideCount: auditField.integer() },
});

/** An editor sent a slider's draft (`version`) for approval. */
export const StorefrontSliderSubmitted = defineAuditAction({
  action: 'storefront.slider.submitted',
  targetType: SLIDER_TARGET,
  actors: ['authenticated'],
  after: { version: auditField.integer() },
});

/** An admin published a slider's draft. `before`: the version published until now (0: none). */
export const StorefrontSliderPublished = defineAuditAction({
  action: 'storefront.slider.published',
  targetType: SLIDER_TARGET,
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: { version: auditField.integer(), slideCount: auditField.integer() },
});

/** An editor copied an earlier published version of a slider into its draft (`from`). */
export const StorefrontSliderRestored = defineAuditAction({
  action: 'storefront.slider.restored',
  targetType: SLIDER_TARGET,
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: { version: auditField.integer(), from: auditField.integer() },
});

/** An editor renamed a slider. */
export const StorefrontSliderRenamed = defineAuditAction({
  action: 'storefront.slider.renamed',
  targetType: SLIDER_TARGET,
  actors: ['authenticated'],
  after: { version: auditField.integer() },
});

/** An admin paused a whole slider; `version` is the published one buyers no longer see. */
export const StorefrontSliderPaused = defineAuditAction({
  action: 'storefront.slider.paused',
  targetType: SLIDER_TARGET,
  actors: ['authenticated'],
  after: { version: auditField.integer() },
});

/** An admin resumed a paused slider; `version` is the published one buyers see again. */
export const StorefrontSliderResumed = defineAuditAction({
  action: 'storefront.slider.resumed',
  targetType: SLIDER_TARGET,
  actors: ['authenticated'],
  after: { version: auditField.integer() },
});

/** An admin turned one slide of a published slider on or off, at once. */
export const StorefrontSliderSlideSwitched = defineAuditAction({
  action: 'storefront.slider.slide-switched',
  targetType: SLIDER_TARGET,
  actors: ['authenticated'],
  after: { slideId: auditField.id(), on: auditField.boolean() },
});

/**
 * The move of today's slides made this slider (slider PR 1.4), by the worker, once per Market and
 * position. `homeVersionNo`: the home version it put Home top into (0: none).
 */
export const StorefrontSlidesMoved = defineAuditAction({
  action: 'storefront.slider.slides-moved',
  targetType: SLIDER_TARGET,
  actors: ['system'],
  after: {
    position: auditField.enumOf([
      'home.hero',
      'home.mid',
      'category.top',
      'product.below-details',
      'cart.below-lines',
      'landing.top',
    ] as const),
    slideCount: auditField.integer(),
    offCount: auditField.integer(),
    skippedCount: auditField.integer(),
    published: auditField.boolean(),
    homeVersionNo: auditField.integer(),
    homeDraft: auditField.boolean(),
  },
});

/** The audit target type of a brand merge run whose references storefront moved. */
export const BRAND_REFERENCES_TARGET = 'storefront.brand-references';

/**
 * Catalog merged a brand, or undid a merge, and the site's sliders, showcases and brand page menus
 * that named it follow (brands upgrade PR 2.2), by the worker. The target is the merge run.
 * `skippedCount`: sliders and showcases that had no version left to write.
 */
export const StorefrontBrandReferencesMoved = defineAuditAction({
  action: 'storefront.brand-references.moved',
  targetType: BRAND_REFERENCES_TARGET,
  actors: ['system'],
  after: {
    cause: auditField.enumOf(['merged', 'merge-undone'] as const),
    sourceBrandId: auditField.id(),
    targetBrandId: auditField.id(),
    sliderCount: auditField.integer(),
    showcaseCount: auditField.integer(),
    menuPageCount: auditField.integer(),
    skippedCount: auditField.integer(),
  },
});

/** An editor archived a slider; `published` says buyers could see it before it was paused. */
export const StorefrontSliderArchived = defineAuditAction({
  action: 'storefront.slider.archived',
  targetType: SLIDER_TARGET,
  actors: ['authenticated'],
  before: { version: auditField.integer(), published: auditField.boolean() },
});

/** The audit target type of a storefront showcase. */
export const STOREFRONT_SHOWCASE_TARGET = 'storefront.showcase';

const SHOWCASE_CONTENT = auditField.enumOf(SHOWCASE_CONTENTS);
const SHOWCASE_LAYOUT = auditField.enumOf(SHOWCASE_LAYOUTS);

/** An editor created a showcase (a draft); `copied` says it was a copy of another one. */
export const StorefrontShowcaseCreated = defineAuditAction({
  action: 'storefront.showcase.create',
  targetType: STOREFRONT_SHOWCASE_TARGET,
  actors: ['authenticated'],
  after: { content: SHOWCASE_CONTENT, copied: auditField.boolean() },
});

/**
 * An editor saved a showcase's draft. The counts of the item lists are audited, so a change of
 * the pinned products shows in the trail (design section 8); never their ids or the texts.
 */
export const StorefrontShowcaseDraftChanged = defineAuditAction({
  action: 'storefront.showcase.draft-change',
  targetType: STOREFRONT_SHOWCASE_TARGET,
  actors: ['authenticated'],
  after: {
    versionNo: auditField.integer(),
    layout: SHOWCASE_LAYOUT,
    chosenCount: auditField.integer(),
    pinnedCount: auditField.integer(),
    excludedCount: auditField.integer(),
    pinsChanged: auditField.boolean(),
  },
});

/** A platform admin published a showcase's draft: it is the version buyers see. */
export const StorefrontShowcasePublished = defineAuditAction({
  action: 'storefront.showcase.publish',
  targetType: STOREFRONT_SHOWCASE_TARGET,
  // `system`: ticked in a page's schedule and published with it by the worker (page editor 4.1).
  actors: ['authenticated', 'system'],
  after: { versionNo: auditField.integer(), pinnedCount: auditField.integer() },
});

/** An editor paused a showcase: every page stops showing it at once. */
export const StorefrontShowcasePaused = defineAuditAction({
  action: 'storefront.showcase.pause',
  targetType: STOREFRONT_SHOWCASE_TARGET,
  actors: ['authenticated'],
  after: { versionNo: auditField.integer() },
});

/** A platform admin resumed a paused showcase. */
export const StorefrontShowcaseResumed = defineAuditAction({
  action: 'storefront.showcase.resume',
  targetType: STOREFRONT_SHOWCASE_TARGET,
  actors: ['authenticated'],
  after: { versionNo: auditField.integer() },
});

/**
 * The window of a showcase changed; `live` says buyers could already see it, `recurring` that a
 * weekly recurrence (phase 5) holds after the change.
 */
export const StorefrontShowcaseWindowChanged = defineAuditAction({
  action: 'storefront.showcase.window-change',
  targetType: STOREFRONT_SHOWCASE_TARGET,
  actors: ['authenticated'],
  after: {
    hasStart: auditField.boolean(),
    hasEnd: auditField.boolean(),
    recurring: auditField.boolean(),
    live: auditField.boolean(),
  },
});

/** A platform admin archived a showcase; `wasPublished` says it had a live version. */
export const StorefrontShowcaseArchived = defineAuditAction({
  action: 'storefront.showcase.archive',
  targetType: STOREFRONT_SHOWCASE_TARGET,
  actors: ['authenticated'],
  after: { wasPublished: auditField.boolean() },
});

/**
 * An admin made a one-time preview link of one version of a page (page editor PR 1.1). The token
 * is never written; the link's own id is not either (the page is the target).
 */
export const StorefrontPagePreviewStarted = defineAuditAction({
  action: 'storefront.page.preview',
  targetType: STOREFRONT_PAGE_TARGET,
  actors: ['authenticated'],
  after: {
    version: auditField.enumOf(['draft', 'published', 'earlier'] as const),
    versionNo: auditField.integer(),
    lifetimeSeconds: auditField.integer(),
  },
});

/**
 * An admin made a one-time link that shows a page with one saved version of a slider (Preview page
 * in the slider's editor). No token and no text.
 */
export const StorefrontSliderPagePreviewStarted = defineAuditAction({
  action: 'storefront.slider.page-preview',
  targetType: SLIDER_TARGET,
  actors: ['authenticated'],
  after: {
    pageId: auditField.id(),
    pageVersionNo: auditField.integer(),
    version: auditField.integer(),
    lifetimeSeconds: auditField.integer(),
  },
});

export const STOREFRONT_AUDIT_ACTIONS = [
  StorefrontSliderPagePreviewStarted,
  StorefrontBrandReferencesMoved,
  StorefrontPagePreviewStarted,
  StorefrontLayoutConverted,
  StorefrontFooterDraftSaved,
  StorefrontFooterPublished,
  StorefrontFooterRestored,
  StorefrontSiteMenuDraftSaved,
  StorefrontSiteMenuPublished,
  StorefrontSiteMenuRestored,
  StorefrontMegaMenuCreated,
  StorefrontMegaMenuDraftSaved,
  StorefrontMegaMenuPublished,
  StorefrontMegaMenuRestored,
  StorefrontMegaMenuRenamed,
  StorefrontMegaMenuArchived,
  StorefrontMegaMenuSettingsChanged,
  StorefrontMegaMenuPageChanged,
  StorefrontSliderCreated,
  StorefrontSliderDraftSaved,
  StorefrontSliderSubmitted,
  StorefrontSliderPublished,
  StorefrontSliderRestored,
  StorefrontSliderRenamed,
  StorefrontSliderPaused,
  StorefrontSliderResumed,
  StorefrontSliderSlideSwitched,
  StorefrontSliderArchived,
  StorefrontSlidesMoved,
  StorefrontAppearanceChanged,
  StorefrontSearchSettingsChanged,
  StorefrontSiteLogoUploaded,
  StorefrontSiteLogoChanged,
  StorefrontSeoSettingsChanged,
  StorefrontPageCreated,
  StorefrontPageLayoutSaved,
  StorefrontPageLayoutDeleted,
  StorefrontPageUpdated,
  StorefrontDraftChanged,
  StorefrontPagePublished,
  StorefrontPageScheduled,
  StorefrontPageScheduleCancelled,
  StorefrontPageScheduleRan,
  StorefrontPageArchived,
  StorefrontPageDeleted,
  StorefrontSlideCreated,
  StorefrontSlideDraftChanged,
  StorefrontSlideSubmitted,
  StorefrontSlidePublished,
  StorefrontSlidePaused,
  StorefrontSlideResumed,
  StorefrontSlideArchived,
  StorefrontSlideReordered,
  StorefrontSlideImageUploaded,
  StorefrontSeoImageUploaded,
  StorefrontSiteIconChanged,
  StorefrontPopupCreated,
  StorefrontPopupDraftChanged,
  StorefrontPopupDuplicated,
  StorefrontPopupRestored,
  StorefrontPopupSubmitted,
  StorefrontPopupPublished,
  StorefrontPopupPaused,
  StorefrontPopupResumed,
  StorefrontPopupArchived,
  StorefrontPopupPreviewStarted,
  StorefrontPopupSettingsChanged,
  StorefrontShowcaseCreated,
  StorefrontShowcaseDraftChanged,
  StorefrontShowcasePublished,
  StorefrontShowcasePaused,
  StorefrontShowcaseResumed,
  StorefrontShowcaseWindowChanged,
  StorefrontShowcaseArchived,
] as const;
