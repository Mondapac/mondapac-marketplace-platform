import { STOREFRONT_MODULES } from '@mondapac/ui/storefront-modules';
import type { Layout, LayoutRules } from './layout-types.ts';

// The storefront pages as the admin panel reads and writes them (apps/api storefront module:
// admin-storefront.controller.ts, storefront.dto.ts and domain/templates.ts, page-settings.ts).
// The permission keys, limits and closed lists of the Pages screens live here, once.

export const PAGE_READ_PERMISSION = 'storefront.page.read';
export const PAGE_EDIT_PERMISSION = 'storefront.page.edit';
/** Reads how often each module of a page was shown and clicked (engagement block counts). */
export const PAGE_STATS_PERMISSION = 'storefront.page.stats';
export const PAGE_CREATE_PERMISSION = 'storefront.page.create';
/** Protected keys: only a platform administrator holds them. */
export const PAGE_PUBLISH_PERMISSION = 'storefront.page.publish';
export const PAGE_ARCHIVE_PERMISSION = 'storefront.page.archive';

/** Save a landing page's structure as a layout, and delete one (page editor PR 3.1). */
export const PAGE_LAYOUT_MANAGE_PERMISSION = 'storefront.page-layout.manage';
export const PAGE_LAYOUTS_API_PATH = 'storefront/admin/page-layouts';
export const saveLayoutPath = (page: string): string =>
  `storefront/admin/pages/${encodeURIComponent(page)}/save-as-layout`;
/** The layout name's longest length (storefront `LAYOUT_NAME_MAX`). */
export const LAYOUT_NAME_MAX = 80;

/** What the editor's "More" menu may offer: copying needs the create key, saving a layout its own. */
export interface PageStarts {
  readonly copy: boolean;
  readonly saveLayout: boolean;
}

export const PAGES_API_PATH = 'storefront/admin/pages';
/** The Pages super list, its tabs' counts and its export (fixed paths: never read as a page id). */
export const PAGES_LIST_API_PATH = `${PAGES_API_PATH}/list`;
export const PAGES_COUNTS_API_PATH = `${PAGES_API_PATH}/counts`;
export const PAGES_EXPORT_API_PATH = `${PAGES_API_PATH}/export`;
/** The saved-filter key of the list in the shared registry. */
export const PAGES_SAVED_KEY = 'admin.storefront.pages';
export const CATALOGUE_API_PATH = 'storefront/admin/catalogue';
export const PAGES_PATH = '/content';
export const NEW_PAGE_PATH = '/content/pages/new';
export const pagePath = (page: string): string => `/content/pages/${page}`;

export const TITLE_MAX = 120;
export const SLUG_MAX = 80;
/** A dynamic page is served at `/l/<slug>`. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/** The templates an admin may create a page from (storefront `DYNAMIC_TEMPLATE_KEYS`). */
export const DYNAMIC_TEMPLATES = [
  'campaign-landing',
  'brand-page',
  'product-spotlight',
  'info-page',
] as const;
export type DynamicTemplate = (typeof DYNAMIC_TEMPLATES)[number];

export const PAGE_STATUSES = [
  'default',
  'draft',
  'scheduled',
  'published',
  'ended',
  'archived',
] as const;
export type PageStatus = (typeof PAGE_STATUSES)[number];

export const EDIT_LEVELS = ['full', 'limited', 'locked', 'navigation'] as const;
export type EditLevel = (typeof EDIT_LEVELS)[number];

export const isKnownStatus = (value: string): value is PageStatus =>
  (PAGE_STATUSES as readonly string[]).includes(value);
export const isKnownEditLevel = (value: string): value is EditLevel =>
  (EDIT_LEVELS as readonly string[]).includes(value);
export const isKnownTemplate = (value: string): value is DynamicTemplate =>
  (DYNAMIC_TEMPLATES as readonly string[]).includes(value);

export interface PageSummary {
  readonly id: string | null;
  readonly kind: string;
  readonly systemKey: string | null;
  readonly slug: string | null;
  readonly path: string;
  readonly templateKey: string;
  readonly title: string;
  readonly editLevel: string;
  /** A legal page (terms, privacy, seller terms): an admin who changed its draft may not publish it. */
  readonly legal?: boolean;
  readonly status: string;
  readonly hasDraft: boolean;
  readonly publishedVersionNo: number | null;
  readonly publishedAt: string | null;
  readonly updatedAt: string | null;
}

export interface PageList {
  readonly pages: readonly PageSummary[];
}

export interface CatalogueTemplate {
  readonly key: string;
  readonly scope: string;
  readonly linkable: readonly string[];
}

export interface CatalogueArrangement {
  readonly key: string;
  readonly templateKey: string;
}

export interface Catalogue {
  readonly templates: readonly CatalogueTemplate[];
  /** The ready arrangements a new page may start from (PR 3.1). */
  readonly arrangements?: readonly CatalogueArrangement[];
}

/** A layout an admin saved (`GET storefront/admin/page-layouts`). */
export interface PageLayoutSummary {
  readonly id: string;
  readonly name: string;
  readonly templateKey: string;
  readonly moduleCount: number;
  readonly sectionCount: number;
  readonly createdAt: string;
}

/** The new-page address that starts as a copy of a page. */
export const copyPagePath = (page: string): string =>
  `${NEW_PAGE_PATH}?copy=${encodeURIComponent(page)}`;

/** The page's own key in the editor URL: its id, or the key of an unchanged system page. */
export const pageRef = (page: PageSummary): string | null => page.id ?? page.systemKey;

/** The navigation is edited on its own tab, so it is not a row of the list. */
export const listedPages = (pages: readonly PageSummary[]): readonly PageSummary[] =>
  pages.filter(
    (page) =>
      page.editLevel !== 'navigation' &&
      page.systemKey !== 'navigation' &&
      isOfferedTemplate(page.templateKey),
  );

/** The module registry keeps some templates in code without promising them (spotlight, express). */
export const isOfferedTemplate = (templateKey: string): boolean =>
  !(templateKey in STOREFRONT_MODULES.notOffered);

/**
 * Whether Add module may offer a module on a page: one the buyer site does not draw yet is offered
 * only on a page the site does not have yet either, so no live page ever gets a gap.
 */
export const isDrawnOn = (templateKey: string, module: string): boolean =>
  !(module in STOREFRONT_MODULES.notDrawnYet.modules) ||
  templateKey in STOREFRONT_MODULES.notDrawnYet.pages;

// The page editor: one page as `GET storefront/admin/pages/:page` answers it (storefront.dto.ts
// `PageDetailBody`), and the routes of its draft changes.

export interface SlotDefinition {
  readonly key: string;
  /** `fixed`: the app fills it (a listing, the results); nothing is added there. */
  readonly kind: string;
  readonly modules: readonly string[];
  readonly min: number;
  readonly max: number;
  readonly width: string;
}

export interface Placement {
  readonly id: string;
  readonly module: string;
  readonly enabled: boolean;
  /** The module's settings: plain data, never markup (storefront `parseModuleConfig`). */
  readonly config: Readonly<Record<string, unknown>>;
  /** The module's revision the editor saw; sent back with a change so a stale one is refused (409). */
  readonly revision?: number;
}
export type Placements = Readonly<Record<string, readonly Placement[]>>;

export interface Seo {
  readonly title?: string;
  readonly description?: string;
  readonly image?: { readonly ref: string; readonly alt: string };
}

export interface PendingSettings {
  readonly title: string;
  readonly slug?: string;
  readonly seo: Seo;
  readonly linked?: { readonly type: string; readonly id: string } | null;
  readonly startsAt?: string | null;
  readonly endsAt?: string | null;
}

export interface PageDetail extends PageSummary {
  readonly seo: Seo;
  readonly linked: { readonly type: string; readonly id: string } | null;
  readonly startsAt: string | null;
  readonly endsAt: string | null;
  readonly archivedRedirect: string | null;
  readonly slots: readonly SlotDefinition[];
  readonly draft: {
    readonly versionNo: number | null;
    readonly placements: Placements;
    /** The sections and columns of the draft; null: the page takes no layout (as before). */
    readonly layout?: Layout | null;
    /** False: the layout is implied (one section per module), nothing stored yet. */
    readonly layoutStored?: boolean;
    readonly layoutRevision?: number;
    /** What publishing puts on the page; null: the page's own settings stay. */
    readonly settings: PendingSettings | null;
    readonly updatedAt: string | null;
    /** The reader changed this draft (a legal page then needs another admin to publish it). */
    readonly editedByYou?: boolean;
  };
  readonly published: {
    readonly versionNo: number;
    readonly placements: Placements;
    readonly layout?: Layout | null;
  } | null;
  /** What the page allows of sections and columns; null: no layout on this page. */
  readonly layoutRules?: LayoutRules | null;
  /** Module texts of the draft with a blocked word: a warning, the draft is saved all the same. */
  readonly blockedFields: readonly {
    readonly slot: string;
    readonly placementId: string;
    readonly module: string;
    readonly path: string;
  }[];
  /**
   * Texts of the draft that state a price or a percentage, on a page that shows plans (membership
   * plan section 13): the number does not follow the plan. A warning. Absent: an older API.
   */
  readonly priceFields?: readonly {
    readonly slot: string;
    readonly placementId: string;
    readonly module: string;
    readonly path: string;
  }[];
  readonly versions: readonly PageVersion[];
  /** The page's active schedule (page editor PR 4.1); null or absent: none. */
  readonly schedule?: PageSchedule | null;
}

/** A scheduled publish, with its optional automatic return (page editor PR 4.1). */
export interface PageSchedule {
  readonly id: string;
  /** `scheduled`: waits to publish; `live`: published, its return waits. */
  readonly state: 'scheduled' | 'live';
  readonly publishAt: string;
  readonly revertAt: string | null;
  /** The Market's zone the times were set in, and the times there (YYYY-MM-DDTHH:mm). */
  readonly timeZone: string;
  readonly publishAtLocal: string;
  readonly revertAtLocal: string | null;
  /** The draft number frozen when scheduled. */
  readonly versionNo: number;
  /** The draft changed after it was scheduled: those changes are not part of it. */
  readonly draftChangedSince: boolean;
  readonly showcaseIds: readonly string[];
  readonly createdAt: string;
}

export const VERSION_STATES = ['draft', 'published', 'retired'] as const;

export const CHANGE_KINDS = [
  'section-added',
  'section-removed',
  'section-changed',
  'module-added',
  'module-removed',
  'module-changed',
  'module-switched',
  'module-moved',
  'settings-changed',
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

/** One change a version made (storefront `version-changes.ts`): names only, never a value. */
export interface VersionChangeLine {
  readonly kind: string;
  readonly slot: string | null;
  readonly module: string | null;
  /** A section's title, when it has one. */
  readonly name: string | null;
  /** The names of the settings that differ. */
  readonly fields: readonly string[];
}

export interface VersionChangeCounts {
  readonly sectionsAdded: number;
  readonly sectionsRemoved: number;
  readonly sectionsChanged: number;
  readonly modulesAdded: number;
  readonly modulesRemoved: number;
  readonly modulesChanged: number;
  readonly modulesSwitched: number;
  readonly modulesMoved: number;
  readonly settingsChanged: number;
}

export interface PageVersion {
  readonly id: string;
  readonly versionNo: number;
  /** `draft`, `published` (what buyers see) or `retired` (earlier published versions). */
  readonly state: string;
  readonly createdAt: string;
  readonly publishedAt: string | null;
  /** The name an admin gave it ("Spring sale"); null: none. */
  readonly name?: string | null;
  /** Who last changed a draft or published the version; `displayName` null: a former member. */
  readonly by?: { readonly displayName: string | null } | null;
  /** It holds page settings (title, address, window...) a restore can bring back. */
  readonly hasSettings?: boolean;
  /** Nothing older to compare with: the changes are everything it holds. */
  readonly baseline?: boolean;
  /** What it changed compared with the version before it (a draft: with the published one). */
  readonly changes?: {
    readonly counts: VersionChangeCounts;
    readonly total: number;
    readonly lines: readonly VersionChangeLine[];
  };
}

/** The key the editor URL and the draft routes name the page by. */
export const detailRef = (page: PageDetail): string => page.id ?? page.systemKey ?? '';

export const settingsPagePath = (page: string): string => `${pagePath(page)}/settings`;
export const slotModulesPath = (page: string, slot: string): string =>
  `${PAGES_API_PATH}/${encodeURIComponent(page)}/slots/${encodeURIComponent(slot)}/modules`;
export const modulePath = (page: string, slot: string, placement: string): string =>
  `${slotModulesPath(page, slot)}/${encodeURIComponent(placement)}`;
export const slotOrderPath = (page: string, slot: string): string =>
  `${PAGES_API_PATH}/${encodeURIComponent(page)}/slots/${encodeURIComponent(slot)}/order`;
export const pageApiPath = (page: string): string =>
  `${PAGES_API_PATH}/${encodeURIComponent(page)}`;

export const PAGE_EDIT_LEVEL_LOCKED = 'locked';
/** A page that takes no change: locked in the app, archived, or no edit permission. */
export const isReadOnlyPage = (page: PageSummary, canEdit: boolean): boolean =>
  !canEdit || page.status === 'archived' || page.editLevel === 'locked';

export const versionsPagePath = (page: string): string => `${pagePath(page)}/versions`;
export const versionNamePath = (page: string, versionId: string): string =>
  `${pageApiPath(page)}/versions/${encodeURIComponent(versionId)}/name`;
export const discardDraftPath = (page: string): string => `${pageApiPath(page)}/discard-draft`;
export const restorePath = (page: string): string => `${pageApiPath(page)}/restore`;
export const publishPath = (page: string): string => `${pageApiPath(page)}/publish`;
export const archivePath = (page: string): string => `${pageApiPath(page)}/archive`;
/** Scheduling (page editor PR 4.1): alone, with ticked showcases, and cancelling one. */
export const schedulePath = (page: string): string => `${pageApiPath(page)}/schedule`;
export const scheduleWithShowcasesPath = (page: string): string =>
  `${pageApiPath(page)}/schedule-with-showcases`;
export const cancelSchedulePath = (page: string, schedule: string): string =>
  `${pageApiPath(page)}/schedules/${encodeURIComponent(schedule)}`;

/** The draft's layout command (one command for every move and section change). */
export const draftLayoutPath = (page: string): string => `${pageApiPath(page)}/draft/layout`;

/** The answer of the list route (the list query contract of the panel's super lists). */
export interface PageListPage {
  readonly items: readonly PageSummary[];
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: 'pages' | 'prev-next';
  readonly hasNext: boolean;
}

/**
 * The templates the list can filter by: the four an admin creates a landing page from, and the
 * information pages of the footer and the plan pages (the other system pages each have a template
 * of their own).
 */
export const LIST_TEMPLATES = ['system.info', 'system.membership', ...DYNAMIC_TEMPLATES] as const;

/** Whether a page has a buyer-site address that can be opened as it stands (no `:parameter`). */
export const hasFixedAddress = (page: Pick<PageSummary, 'path'>): boolean =>
  !page.path.includes(':');
