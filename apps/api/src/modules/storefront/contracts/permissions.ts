import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of the storefront (content-management analysis 7; john 17 Oct). A
// content editor reads pages, edits drafts and creates dynamic pages; what buyers see changes
// only when a platform admin publishes a page, archives one or approves the navigation, so those
// three keys are protected (only the Platform Administrator holds them by definition). No
// default role holds any key yet, so the role seed is unchanged: a platform admin gives the
// editor keys to a custom role (for example "Storefront content editor").

/** See the storefront pages, their drafts and versions, and the navigation draft. */
export const STOREFRONT_PAGE_READ = definePermission('storefront', {
  key: 'storefront.page.read',
  scope: 'platform',
  protected: false,
});

/** Change a page's draft (its modules) and its settings. */
export const STOREFRONT_PAGE_EDIT = definePermission('storefront', {
  key: 'storefront.page.edit',
  scope: 'platform',
  protected: false,
});

/** Create a dynamic page from a template. */
export const STOREFRONT_PAGE_CREATE = definePermission('storefront', {
  key: 'storefront.page.create',
  scope: 'platform',
  protected: false,
});

/**
 * Save a page's structure as a layout everyone who creates pages can start from, and delete a saved
 * layout (page editor PR 3.1). Not protected: it changes no page buyers see.
 */
export const STOREFRONT_PAGE_LAYOUT_MANAGE = definePermission('storefront', {
  key: 'storefront.page-layout.manage',
  scope: 'platform',
  protected: false,
});

/** Publish a page's draft, so buyers see it. */
export const STOREFRONT_PAGE_PUBLISH = definePermission('storefront', {
  key: 'storefront.page.publish',
  scope: 'platform',
  protected: true,
});

/** Archive a dynamic page (it stops being served; its URL may send buyers elsewhere). */
export const STOREFRONT_PAGE_ARCHIVE = definePermission('storefront', {
  key: 'storefront.page.archive',
  scope: 'platform',
  protected: true,
});

/**
 * See how often each block of a page was shown and clicked (personalization 1d-3): aggregate
 * daily numbers only, never who saw or clicked. The counts live in engagement, which checks this
 * key; a read key, so it is not protected.
 */
export const STOREFRONT_PAGE_STATS = definePermission('storefront', {
  key: 'storefront.page.stats',
  scope: 'platform',
  protected: false,
});

/** Change the navigation draft: the left-rail items and the Browse drawer's categories. */
export const STOREFRONT_NAVIGATION_EDIT = definePermission('storefront', {
  key: 'storefront.navigation.edit',
  scope: 'platform',
  protected: false,
});

/** Approve the navigation draft, so buyers see it. Separate from publishing pages. */
export const STOREFRONT_NAVIGATION_APPROVE = definePermission('storefront', {
  key: 'storefront.navigation.approve',
  scope: 'platform',
  protected: true,
});

/** See the slide library, a slide's draft and versions. */
export const STOREFRONT_SLIDE_READ = definePermission('storefront', {
  key: 'storefront.slide.read',
  scope: 'platform',
  protected: false,
});

/** Create slides, change drafts, submit for approval, restore a version, copy and archive. */
export const STOREFRONT_SLIDE_EDIT = definePermission('storefront', {
  key: 'storefront.slide.edit',
  scope: 'platform',
  protected: false,
});

/** Pause a live slide (it stops being served at once, no approval). Resuming needs publish. */
export const STOREFRONT_SLIDE_PAUSE = definePermission('storefront', {
  key: 'storefront.slide.pause',
  scope: 'platform',
  protected: false,
});

/** Approve a slide's draft so buyers see it, and resume a paused slide. */
export const STOREFRONT_SLIDE_PUBLISH = definePermission('storefront', {
  key: 'storefront.slide.publish',
  scope: 'platform',
  protected: true,
});

/** See the popup list, a popup's draft and versions. */
export const STOREFRONT_POPUP_READ = definePermission('storefront', {
  key: 'storefront.popup.read',
  scope: 'platform',
  protected: false,
});

/** Create popups, change drafts, send them for approval and archive. */
export const STOREFRONT_POPUP_EDIT = definePermission('storefront', {
  key: 'storefront.popup.edit',
  scope: 'platform',
  protected: false,
});

/** Pause a live popup (it stops being served at once, no approval). Resuming needs approve. */
export const STOREFRONT_POPUP_PAUSE = definePermission('storefront', {
  key: 'storefront.popup.pause',
  scope: 'platform',
  protected: false,
});

/**
 * Approve a popup's draft so buyers see it, and resume a paused popup. Never the admin who saved
 * or sent that draft (two people). Protected: only the Platform Administrator holds it by default.
 */
export const STOREFRONT_POPUP_APPROVE = definePermission('storefront', {
  key: 'storefront.popup.approve',
  scope: 'platform',
  protected: true,
});

/** See the SEO settings of the Market, their history and which fields can be changed. Read only. */
export const STOREFRONT_SEO_VIEW = definePermission('storefront', {
  key: 'storefront.seo.view',
  scope: 'platform',
  protected: false,
});

/**
 * Change the texts and templates of the SEO settings: site name, title template, default
 * description and share image, seller pages, social profiles and the page-type templates. No
 * default role holds it; a platform admin gives it to a custom role.
 */
export const STOREFRONT_SEO_EDIT = definePermission('storefront', {
  key: 'storefront.seo.edit',
  scope: 'platform',
  protected: false,
});

/**
 * Change what search engines are told about the business and whether they may index the site: the
 * indexing switch, the logo, trading and legal names, ABN, address, contact, verification codes and
 * the analytics id. Protected; every change also needs a fresh admin second factor and is refused
 * in an acting-as session.
 */
export const STOREFRONT_SEO_MANAGE = definePermission('storefront', {
  key: 'storefront.seo.manage',
  scope: 'platform',
  protected: true,
});

/** See the Appearance tab of the Storefront settings (today the logo card): what the buyer site looks like. Read only. */
export const STOREFRONT_APPEARANCE_VIEW = definePermission('storefront', {
  key: 'storefront.appearance.view',
  scope: 'platform',
  protected: false,
});

/** Change the Appearance tab: upload logo pictures and change what the site header and footer show, at once. Later cards (colours, fonts) use the same key. */
export const STOREFRONT_APPEARANCE_MANAGE = definePermission('storefront', {
  key: 'storefront.appearance.manage',
  scope: 'platform',
  protected: false,
});

/** See the Site search page of the Storefront settings: the popular searches of the buyer site. Read only. */
export const STOREFRONT_SEARCH_SETTINGS_VIEW = definePermission('storefront', {
  key: 'storefront.search-settings.view',
  scope: 'platform',
  protected: false,
});

/**
 * Change the Site search page: the words and categories buyers are offered to search, at once and
 * with no draft. Protected, like publishing the menus: only the Platform Administrator holds it by
 * definition.
 */
export const STOREFRONT_SEARCH_SETTINGS_MANAGE = definePermission('storefront', {
  key: 'storefront.search-settings.manage',
  scope: 'platform',
  protected: true,
});

/**
 * See the footer of the buyer site (CMS › Footer, footer management v3): its draft, the version
 * buyers see and the version history. Read only.
 */
export const STOREFRONT_FOOTER_READ = definePermission('storefront', {
  key: 'storefront.footer.read',
  scope: 'platform',
  protected: false,
});

/** Save the footer draft (trust bar, about text, contact lines, link columns, bottom bar). Buyers see nothing until it is published. */
export const STOREFRONT_FOOTER_EDIT = definePermission('storefront', {
  key: 'storefront.footer.edit',
  scope: 'platform',
  protected: false,
});

/**
 * Publish the footer draft so buyers see it, and copy an earlier published version back into the
 * draft (restore). Protected, like publishing pages: only the Platform Administrator holds it by
 * definition.
 */
export const STOREFRONT_FOOTER_PUBLISH = definePermission('storefront', {
  key: 'storefront.footer.publish',
  scope: 'platform',
  protected: true,
});

/**
 * See the mega menus of the buyer site (CMS › Mega menus): each menu's draft, the version buyers
 * see and its history. Read only.
 */
export const STOREFRONT_MEGA_MENU_READ = definePermission('storefront', {
  key: 'storefront.mega-menu.read',
  scope: 'platform',
  protected: false,
});

/**
 * Create, copy and rename mega menus, save their drafts, and search the pages a menu may link to
 * (unpublished landing pages among them). Buyers see nothing until a publish.
 */
export const STOREFRONT_MEGA_MENU_EDIT = definePermission('storefront', {
  key: 'storefront.mega-menu.edit',
  scope: 'platform',
  protected: false,
});

/**
 * Publish a mega menu's draft so buyers see it, copy an earlier published version back into the
 * draft (restore) and archive a menu. Protected, like publishing the footer: only the Platform
 * Administrator holds it by definition.
 */
export const STOREFRONT_MEGA_MENU_PUBLISH = definePermission('storefront', {
  key: 'storefront.mega-menu.publish',
  scope: 'platform',
  protected: true,
});

/** See the showcase library (CMS › Showcases), a showcase's draft, versions and where it is used. */
export const STOREFRONT_SHOWCASE_READ = definePermission('storefront', {
  key: 'storefront.showcase.read',
  scope: 'platform',
  protected: false,
});

/**
 * Create showcases, copy them and change their drafts (settings, chosen, pinned and left-out
 * items, and the window of one never published). Buyers see nothing until a publish.
 */
export const STOREFRONT_SHOWCASE_EDIT = definePermission('storefront', {
  key: 'storefront.showcase.edit',
  scope: 'platform',
  protected: false,
});

/** Pause a live showcase: every page stops showing it at once. Resuming needs publish. */
export const STOREFRONT_SHOWCASE_PAUSE = definePermission('storefront', {
  key: 'storefront.showcase.pause',
  scope: 'platform',
  protected: false,
});

/**
 * Publish a showcase's draft so buyers see it, resume a paused one, change the window of a
 * published one and archive. Protected: only the Platform Administrator holds it by definition.
 */
export const STOREFRONT_SHOWCASE_PUBLISH = definePermission('storefront', {
  key: 'storefront.showcase.publish',
  scope: 'platform',
  protected: true,
});

export const STOREFRONT_PERMISSIONS = declarePermissions('storefront', [
  STOREFRONT_APPEARANCE_VIEW,
  STOREFRONT_APPEARANCE_MANAGE,
  STOREFRONT_PAGE_READ,
  STOREFRONT_PAGE_EDIT,
  STOREFRONT_PAGE_CREATE,
  STOREFRONT_PAGE_LAYOUT_MANAGE,
  STOREFRONT_PAGE_PUBLISH,
  STOREFRONT_PAGE_ARCHIVE,
  STOREFRONT_PAGE_STATS,
  STOREFRONT_NAVIGATION_EDIT,
  STOREFRONT_NAVIGATION_APPROVE,
  STOREFRONT_SLIDE_READ,
  STOREFRONT_SLIDE_EDIT,
  STOREFRONT_SLIDE_PAUSE,
  STOREFRONT_SLIDE_PUBLISH,
  STOREFRONT_POPUP_READ,
  STOREFRONT_POPUP_EDIT,
  STOREFRONT_POPUP_PAUSE,
  STOREFRONT_POPUP_APPROVE,
  STOREFRONT_SEO_VIEW,
  STOREFRONT_SEO_EDIT,
  STOREFRONT_SEO_MANAGE,
  STOREFRONT_SEARCH_SETTINGS_VIEW,
  STOREFRONT_SEARCH_SETTINGS_MANAGE,
  STOREFRONT_FOOTER_READ,
  STOREFRONT_FOOTER_EDIT,
  STOREFRONT_FOOTER_PUBLISH,
  STOREFRONT_MEGA_MENU_READ,
  STOREFRONT_MEGA_MENU_EDIT,
  STOREFRONT_MEGA_MENU_PUBLISH,
  STOREFRONT_SHOWCASE_READ,
  STOREFRONT_SHOWCASE_EDIT,
  STOREFRONT_SHOWCASE_PAUSE,
  STOREFRONT_SHOWCASE_PUBLISH,
]);
