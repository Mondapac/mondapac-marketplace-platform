// The promotion popups as the admin panel reads and writes them (apps/api storefront module:
// admin-popup.controller.ts, popup.dto.ts and domain/popups.ts). The permission keys, limits and
// closed lists of the screens live here, once.

export const POPUP_READ_PERMISSION = 'storefront.popup.read';
export const POPUP_EDIT_PERMISSION = 'storefront.popup.edit';
export const POPUP_PAUSE_PERMISSION = 'storefront.popup.pause';
export const POPUP_APPROVE_PERMISSION = 'storefront.popup.approve';

export const POPUPS_API_PATH = 'storefront/admin/popups';
export const POPUPS_PATH = '/content/popups';
export const NEW_POPUP_PATH = `${POPUPS_PATH}/new`;
/** The saved-filter key of the list in the shared registry. */
export const POPUPS_SAVED_KEY = 'admin.storefront.popups';
/** The Review link of the list opens the editor with the approval dialog already open. */
export const reviewPath = (popupId: string): string => `${POPUPS_PATH}/${popupId}?review=1`;
export const popupPath = (popupId: string): string => `${POPUPS_PATH}/${popupId}`;

/** The commands of a popup, each a POST on `storefront/admin/popups/:id/<command>`. */
export type PopupCommand = 'submit' | 'approve' | 'pause' | 'resume' | 'archive';
export const commandPath = (popupId: string, command: PopupCommand): string =>
  `${POPUPS_API_PATH}/${popupId}/${command}`;

export const POPUP_FORMATS = ['modal', 'top-bar'] as const;
export type PopupFormat = (typeof POPUP_FORMATS)[number];

/** The status an admin sees (the API derives scheduled, live and ended from the window). */
export const POPUP_STATUSES = [
  'pending',
  'draft',
  'live',
  'scheduled',
  'paused',
  'ended',
  'archived',
] as const;
export type PopupStatus = (typeof POPUP_STATUSES)[number];
export const isKnownStatus = (value: string): value is PopupStatus =>
  (POPUP_STATUSES as readonly string[]).includes(value);
export const isKnownFormat = (value: string): value is PopupFormat =>
  (POPUP_FORMATS as readonly string[]).includes(value);

export const DEVICES = ['all', 'desktop', 'mobile'] as const;
export type PopupDevices = (typeof DEVICES)[number];
export const TRIGGERS = ['delay', 'scroll', 'second-page', 'exit-intent'] as const;
export type PopupTrigger = (typeof TRIGGERS)[number];
export const PAGE_SCOPES = ['all', 'home', 'category', 'product', 'seller', 'landing'] as const;
export type PopupPageScope = (typeof PAGE_SCOPES)[number];
/** The scopes that name one record by its id. */
export const SCOPES_WITH_ID: readonly PopupPageScope[] = [
  'category',
  'product',
  'seller',
  'landing',
];

/**
 * The page scopes the buyer site does not show a popup on yet (apps/api storefront
 * `UNSERVED_PAGE_SCOPES`, popup upgrade Y5): the editor offers them disabled with the reason, and
 * approval refuses them. Popup upgrade PR 4.1 empties this list.
 */
export const UNSERVED_PAGE_SCOPES: readonly PopupPageScope[] = ['seller', 'landing'];
/** Whether the buyer site uses delivery areas yet (apps/api `AREAS_SERVED`; PR 4.2 turns it on). */
export const AREAS_SERVED: boolean = false;

/** Why a popup needs a person beside its status (apps/api `POPUP_ATTENTION`). */
export type PopupAttention = 'target-not-served';

/** The ready-made images of the buyer site (the same set as the slides). */
export const IMAGE_KEYS = [
  'apple',
  'banana',
  'bread',
  'cheese',
  'chicken',
  'coconut',
  'egg',
  'fruits',
  'meat',
  'orange',
  'salmon',
  'watermelon',
] as const;

/** The first path segments a button may open (apps/api storefront `CTA_PATH_ROOTS`). */
export const CTA_PATH_ROOTS: readonly string[] = [
  '',
  'offers',
  'express',
  'certified',
  'sellers',
  'search',
  'c',
  'p',
  's',
  'l',
];

export const HEADLINE_MAX = 60;
export const BODY_MAX = 160;
export const CTA_MAX = 24;
export const EYEBROW_MAX = 40;
export const NAME_MAX = 80;
export const ALT_MAX = 160;
export const MAX_PAGES = 10;
export const MAX_AREAS = 20;
export const MAX_WINDOW_DAYS = 90;
export const PRIORITY_MIN = 1;
export const PRIORITY_MAX = 100;
export const DEFAULT_PRIORITY = 50;
export const DEFAULT_WINDOW_DAYS = 30;
/** The most versions the API lists for a popup. */
export const MAX_VERSIONS_SHOWN = 50;

export interface PopupImage {
  readonly ref: string;
  readonly alt: string;
  readonly decorative: boolean;
}

export interface PopupContent {
  readonly eyebrow: string | null;
  readonly headline: string;
  readonly body: string | null;
  readonly ctaLabel: string;
  readonly ctaPath: string;
  readonly dismissLabel: string | null;
  readonly image: PopupImage | null;
  /** Left out of stored content when there is none. */
  readonly offer?: PopupOfferRef | null;
}

/** The Market's first-order discount, or one promotion by id. */
export type PopupOfferRef =
  { readonly kind: 'first-order' } | { readonly kind: 'promotion'; readonly id: string };

export interface PopupPage {
  readonly scope: PopupPageScope;
  readonly scopeId: string | null;
  readonly includeSubcategories: boolean;
}

export interface PopupTargeting {
  readonly audience: 'everyone';
  readonly devices: PopupDevices;
  readonly areas: readonly string[];
  readonly pages: readonly PopupPage[];
}

export interface PopupTiming {
  readonly trigger: PopupTrigger;
  readonly delaySeconds: number;
  readonly restDays: number | null;
  readonly maxViews: number;
}

/** A row of `GET storefront/admin/popups`. */
export interface PopupSummary {
  readonly id: string;
  readonly format: PopupFormat;
  readonly internalName: string;
  readonly status: PopupStatus;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly priority: number;
  readonly hasDraft: boolean;
  readonly updatedAt: string;
  /** Why the popup needs a person (empty: nothing); a reason this panel does not know is shown too. */
  readonly attention: readonly string[];
}

export interface PopupVersion {
  readonly id: string;
  readonly versionNo: number;
  readonly internalName: string;
  readonly format: PopupFormat;
  readonly content: PopupContent | null;
  readonly targeting: PopupTargeting | null;
  readonly timing: PopupTiming | null;
  readonly priority: number;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly createdAt: string;
  readonly approvedAt: string | null;
}

/** `GET storefront/admin/popups/:id` and the answer of create, update and every command. */
export interface PopupDetail extends PopupSummary {
  readonly draft: PopupVersion | null;
  readonly live: PopupVersion | null;
  /** Fields of the draft with a blocked word: a warning, the draft is saved all the same. */
  readonly blockedFields: readonly string[];
  readonly pending: boolean;
  readonly versions: readonly {
    readonly id: string;
    readonly versionNo: number;
    readonly createdAt: string;
    readonly approvedAt: string | null;
  }[];
}

/** The answer of the list route (the list query contract of the panel's super lists). */
export interface PopupListPage {
  readonly items: readonly PopupSummary[];
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: 'pages' | 'prev-next';
  readonly hasNext: boolean;
}

/** What the signed-in admin may do with popups; each control is absent without its key. */
export interface PopupGates {
  readonly edit: boolean;
  readonly pause: boolean;
  readonly approve: boolean;
}

export const gatesOf = (permissionKeys: readonly string[]): PopupGates => ({
  edit: permissionKeys.includes(POPUP_EDIT_PERMISSION),
  pause: permissionKeys.includes(POPUP_PAUSE_PERMISSION),
  approve: permissionKeys.includes(POPUP_APPROVE_PERMISSION),
});

/** A popup that buyers can see now or will see when its window opens. */
export const isServed = (status: PopupStatus): boolean =>
  status === 'live' || status === 'scheduled';

/** The version the editor shows: the draft when there is one, else the live version. */
export const currentVersion = (popup: PopupDetail): PopupVersion | null =>
  popup.draft ?? popup.live;
