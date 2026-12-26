// The promotion popups as the admin panel reads and writes them (apps/api storefront module:
// admin-popup.controller.ts, popup.dto.ts and domain/popups.ts). The permission keys, limits and
// closed lists of the screens live here, once.

export const POPUP_READ_PERMISSION = 'storefront.popup.read';
/** The translation store's key: without it the editor's Translations line only says so. */
export const POPUP_TRANSLATE_PERMISSION = 'languages.translation.edit';
export const POPUP_EDIT_PERMISSION = 'storefront.popup.edit';
export const POPUP_PAUSE_PERMISSION = 'storefront.popup.pause';
export const POPUP_APPROVE_PERMISSION = 'storefront.popup.approve';

/** The slide image library, whose pictures a popup uses: list and upload. */
export const SLIDE_READ_PERMISSION = 'storefront.slide.read';
export const SLIDE_EDIT_PERMISSION = 'storefront.slide.edit';

export const POPUPS_API_PATH = 'storefront/admin/popups';
/** The offers a popup may advertise (popup edit key; query: `q`, `offer`). */
export const POPUP_OFFERS_PATH = `${POPUPS_API_PATH}/offers`;
export const POPUPS_PATH = '/content/popups';
/** The popups of a span of days and where they overlap (query: `from`, `to`, two instants). */
export const POPUPS_CALENDAR_PATH = `${POPUPS_API_PATH}/calendar`;
export const NEW_POPUP_PATH = `${POPUPS_PATH}/new`;
/** The saved-filter key of the list in the shared registry. */
export const POPUPS_SAVED_KEY = 'admin.storefront.popups';
/** The Review link of the list opens the editor with the approval dialog already open. */
export const reviewPath = (popupId: string): string => `${POPUPS_PATH}/${popupId}?review=1`;
/** The popups that compete with a saved one ({@link PopupOverlaps}). */
export const overlapsPath = (popupId: string): string => `${POPUPS_API_PATH}/${popupId}/overlaps`;
export const popupPath = (popupId: string): string => `${POPUPS_PATH}/${popupId}`;

/** The commands of a popup, each a POST on `storefront/admin/popups/:id/<command>`. */
export type PopupCommand =
  'submit' | 'approve' | 'pause' | 'resume' | 'archive' | 'duplicate' | 'restore';
export const commandPath = (popupId: string, command: PopupCommand): string =>
  `${POPUPS_API_PATH}/${popupId}/${command}`;

export const POPUP_FORMATS = ['modal', 'top-bar'] as const;
export type PopupFormat = (typeof POPUP_FORMATS)[number];

/** Where the text of a top bar stands: in the middle, or at the start of the line. */
export const POPUP_ALIGNMENTS = ['center', 'start'] as const;
export type PopupAlignment = (typeof POPUP_ALIGNMENTS)[number];

/**
 * How a popup window is made: words and a button beside a picture, one designed picture, or the
 * site's own form that makes an account, for guests only (guest sign-up PR 1.1).
 */
export type PopupLayout = 'card' | 'picture' | 'sign-up';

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
/** What an admin chooses from; `page-number` is what a sign-up form has, and nothing else. */
export const TRIGGERS = ['delay', 'scroll', 'second-page', 'exit-intent'] as const;
export type PopupTrigger = (typeof TRIGGERS)[number] | 'page-number';
export const PAGE_SCOPES = ['all', 'home', 'category', 'product', 'seller', 'landing'] as const;
export type PopupPageScope = (typeof PAGE_SCOPES)[number];
/** The scopes that name one record by its id. */
export const SCOPES_WITH_ID: readonly PopupPageScope[] = [
  'category',
  'product',
  'seller',
  'landing',
];

/** Why a popup needs a person beside its status (apps/api `POPUP_ATTENTION`). */
export const POPUP_ATTENTION = [
  'target-not-served',
  'sign-up-off',
  'target-gone',
  'offer-missing',
  'offer-ended',
  'offer-not-running',
  'sign-up-without-offer',
  'not-seen',
  'offer-extended',
  'ends-soon',
  'no-translation',
] as const;
export type PopupAttention = (typeof POPUP_ATTENTION)[number];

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
  'help',
];

/**
 * How a sign-up form looks (guest sign-up PR 1.4): its words alone, a picture beside them, or a
 * designed picture that says them. The form itself is never on a picture.
 */
export const SIGN_UP_LOOKS = ['text', 'picture-text', 'designed'] as const;
export type SignUpLook = (typeof SIGN_UP_LOOKS)[number];

export const HEADLINE_MAX = 60;
export const BODY_MAX = 160;
export const CTA_MAX = 24;
export const EYEBROW_MAX = 40;
export const NAME_MAX = 80;
export const ALT_MAX = 160;
export const DESCRIPTION_MAX = 250;
/** Of a sign-up form: its lines, the page it may open from, and the guests that never see it. */
export const MAX_BENEFITS = 3;
export const BENEFIT_MAX = 60;
/** The most languages with a picture of their own. */
export const MAX_ART_LANGUAGES = 8;
export const PAGE_NUMBER_MIN = 2;
export const PAGE_NUMBER_MAX = 10;
export const HOLDOUT_MAX = 50;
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
  /** The picture phones show instead (popup upgrade PR 3.3); absent or null: the main one. */
  readonly phone?: { readonly ref: string } | null;
}

/** The designed picture that is a whole popup (popup upgrade PR 3.7); both are library uploads. */
export interface PopupPicture {
  readonly desktop: { readonly ref: string };
  /** The tall picture phones show instead; null: the desktop one, smaller. */
  readonly phone: { readonly ref: string } | null;
  /** The words on the picture, for people who cannot see it. */
  readonly description: string;
  /** What the picture opens; null: it is no link. */
  readonly linkPath: string | null;
}

/** The pictures of a sign-up form in one language. */
export interface SignUpPictures {
  /** The tall one beside the form. */
  readonly desktop: { readonly ref: string };
  /** The wide one above the form on a phone; null: phones show the text only. */
  readonly phone: { readonly ref: string } | null;
  /** The words on the picture; null: it has none (never for a designed one). */
  readonly description: string | null;
}
/** The main pictures are for the Market's default language. */
export interface SignUpArt extends SignUpPictures {
  readonly byLanguage: Readonly<Record<string, SignUpPictures>>;
}

/** With the `picture` layout the words, the button and `image` are null, and `picture` is there. */
export interface PopupContent {
  /** Absent: `card`. */
  readonly layout?: PopupLayout;
  readonly eyebrow: string | null;
  readonly headline: string | null;
  readonly body: string | null;
  /** Of a sign-up form: what an account is good for, at most {@link MAX_BENEFITS} lines. */
  readonly benefits?: readonly string[];
  /** Of a sign-up form; absent: `text`. */
  readonly look?: SignUpLook | null;
  /** Of a sign-up form with a picture; null or absent else. */
  readonly art?: SignUpArt | null;
  readonly ctaLabel: string | null;
  readonly ctaPath: string | null;
  readonly dismissLabel: string | null;
  readonly image: PopupImage | null;
  readonly picture?: PopupPicture | null;
  /** Left out of stored content when there is none. */
  readonly offer?: PopupOfferRef | null;
  /** Of a top bar; a modal is always `center`. */
  readonly alignment?: PopupAlignment;
}

/** The Market's first-order discount, one platform promotion, or the special price of a product. */
export type PopupOfferRef =
  | { readonly kind: 'first-order' }
  | { readonly kind: 'promotion'; readonly id: string }
  | { readonly kind: 'product-special'; readonly productId: string };

/** The offers a sign-up form may have: its reward is the first-order discount or nothing. */
export const SIGN_UP_OFFER_KINDS = ['none', 'first-order'] as const;
/** The choices of the editor's Offer section, in their order. */
export const POPUP_OFFER_KINDS = ['none', 'first-order', 'promotion', 'product-special'] as const;
export type PopupOfferKind = PopupOfferRef['kind'];

/** The key the API names an offer by: in `offers` of a popup and as `offer` of the picker's query. */
export const popupOfferKey = (ref: PopupOfferRef): string =>
  ref.kind === 'first-order'
    ? ref.kind
    : `${ref.kind}:${ref.kind === 'promotion' ? ref.id : ref.productId}`;

/** Whether a ref names its offer (a kind chosen without its offer does not yet). */
export const namesOffer = (ref: PopupOfferRef): boolean =>
  ref.kind === 'first-order' || (ref.kind === 'promotion' ? ref.id : ref.productId) !== '';

/** Why an offer that exists is not running (apps/api storefront `SiteOfferHold`). */
export const POPUP_OFFER_HOLDS = [
  'paused',
  'pending-approval',
  'promotions-off',
  'first-order-off',
  'tax-ruling',
  'budget-too-small',
  'budget-used-up',
  'outside-hours',
  'test-mode',
] as const;

/** One offer as it stands now (apps/api storefront `PopupOfferView`). */
export interface PopupOfferView {
  readonly ref: PopupOfferRef;
  /** `missing`: it cannot be advertised any more; `unavailable`: it could not be checked now. */
  readonly status: 'found' | 'missing' | 'unavailable';
  /** live, scheduled, held, waiting, ended or unknown. */
  readonly state: string;
  readonly heldBy: string | null;
  /** Its name, or the product's; for staff only. */
  readonly label: string | null;
  readonly startsAt: string | null;
  readonly endsAt: string | null;
  readonly timeZone: string | null;
  /** The words buyers read, written by the server from the offer itself. */
  readonly offerText: string | null;
  readonly terms: string | null;
}

/** `GET storefront/admin/popups/offers`. */
export interface PopupOfferChoices {
  readonly promotions: 'on' | 'off' | 'unavailable';
  readonly firstOrder: PopupOfferView;
  readonly platform: readonly PopupOfferView[];
  readonly more: boolean;
  readonly chosen: PopupOfferView | null;
}

export interface PopupPage {
  readonly scope: PopupPageScope;
  readonly scopeId: string | null;
  readonly includeSubcategories: boolean;
}

export interface PopupTargeting {
  readonly audience: 'everyone' | 'guests';
  /** Of a sign-up form: the per cent of guests that never sees it, to compare with. */
  readonly holdoutPercent?: number | null;
  readonly devices: PopupDevices;
  readonly areas: readonly string[];
  readonly pages: readonly PopupPage[];
}

export interface PopupTiming {
  readonly trigger: PopupTrigger;
  readonly delaySeconds: number;
  /** Of `page-number`: the page of the visit it opens from. */
  readonly pageNumber?: number | null;
  readonly restDays: number | null;
  readonly maxViews: number;
}

/** What the list and a popup's own page both say of it. */
export interface PopupSummary {
  readonly id: string;
  readonly format: PopupFormat;
  readonly internalName: string;
  readonly status: PopupStatus;
  readonly startsAt: string;
  readonly endsAt: string;
  /** True: no end date (a sign-up form only), and `endsAt` is no date to show. */
  readonly noEnd?: boolean;
  readonly priority: number;
  readonly hasDraft: boolean;
  readonly updatedAt: string;
  /** Why the popup needs a person (empty: nothing); a reason this panel does not know is shown too. */
  readonly attention: readonly string[];
}

/** One page a popup is aimed at, with what it points at (apps/api storefront `PopupWhere`). */
export interface PopupWhere extends PopupPage {
  /** The name of the target, a category after its ancestors; empty when there is none to tell. */
  readonly names: readonly string[];
  /** `gone`: buyers cannot open it any more; `unknown`: its owner did not answer. */
  readonly state: 'ok' | 'gone' | 'unknown';
}

/** A row of `GET storefront/admin/popups` (popup upgrade PR 3.6). */
export interface PopupRow extends PopupSummary {
  /** Null: the stored content can no longer be read. */
  readonly layout?: PopupLayout | null;
  readonly where: readonly PopupWhere[] | null;
  readonly devices: PopupDevices | null;
  /** The offer as it stands now; null: none. */
  readonly offer: PopupOfferView | null;
  /** The last 7 UTC days, today included, approximate; null: the numbers could not be read. */
  readonly views: { readonly shown: number; readonly used: number } | null;
}

/** Two popups a buyer could meet on the same page at the same time; `first` is offered first. */
export interface PopupOverlap {
  readonly first: { readonly id: string; readonly internalName: string };
  readonly second: { readonly id: string; readonly internalName: string };
  readonly startsAt: string;
  readonly endsAt: string;
  /** Neither has an end date. */
  readonly noEnd?: boolean;
  readonly pages: readonly PopupWhere[];
}

/** `GET storefront/admin/popups/calendar`. */
export interface PopupCalendar {
  readonly popups: readonly PopupRow[];
  readonly overlaps: readonly PopupOverlap[];
  readonly moreOverlaps: boolean;
  /** False: the category tree did not answer, so an overlap may be missing. */
  readonly complete: boolean;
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
  /** True: no end date (a sign-up form only), and `endsAt` is no date to show. */
  readonly noEnd?: boolean;
  /** Approval sets the end from the offer; `endsAt` of a draft is the expected end. */
  readonly endsWithOffer: boolean;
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
  /** The offers of the draft and the live version as they stand now, by {@link popupOfferKey}. */
  readonly offers: Readonly<Record<string, PopupOfferView>>;
  /** Who sent the draft that waits for approval; null when none waits. */
  readonly submittedBy: PopupStaff | null;
  /** Whether the Market may show sign-up forms; absent: an API of before the switch. */
  readonly signUpForms?: boolean;
  /** Promotions has another first-order discount now than the sign-up form was saved with. */
  readonly signUpOfferChanged?: boolean;
  /** The signed-in admin wrote or sent the draft that waits, so a second one must approve it. */
  readonly ownDraft: boolean;
  /** Newest first, at most {@link MAX_VERSIONS_SHOWN}. */
  readonly versions: readonly PopupVersionRow[];
}

/** An admin behind a version; null when the account cannot be named. */
export interface PopupStaff {
  readonly displayName: string | null;
}

/** One saved version in the Versions section. */
export interface PopupVersionRow {
  readonly id: string;
  readonly versionNo: number;
  readonly endsAt: string;
  readonly createdAt: string;
  readonly createdBy: PopupStaff;
  readonly approvedAt: string | null;
}

/** A live or scheduled popup a buyer could meet together with the asked one. */
export interface PopupOverlapItem {
  readonly id: string;
  readonly internalName: string;
  readonly status: string;
  readonly priority: number;
  /** What both are shown on. */
  readonly devices: PopupDevices;
  /** Where they meet; `name`: the category or product, when there is one to tell. */
  readonly pages: readonly (PopupPage & { readonly name: string | null })[];
  readonly startsAt: string;
  readonly endsAt: string;
  /** True: no end date (a sign-up form only), and `endsAt` is no date to show. */
  readonly noEnd?: boolean;
  /** The priority that puts the asked popup just before or after this one; null: none is left. */
  readonly before: number | null;
  readonly after: number | null;
}

/** `GET storefront/admin/popups/:id/overlaps`, of the draft (else the live version). */
export interface PopupOverlaps {
  readonly versionNo: number;
  readonly priority: number;
  /** The one buyers are offered first comes first. */
  readonly items: readonly PopupOverlapItem[];
  /** False: some may be missing (categories did not answer, or too many popups). */
  readonly complete: boolean;
}

/** The answer of the list route (the list query contract of the panel's super lists). */
export interface PopupListPage {
  readonly items: readonly PopupRow[];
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

/** Where the popup's pictures may come from: each part needs its own key of the slide library. */
export interface PopupPictureAccess {
  /** The Market whose library is shown; its pictures are read through the panel. */
  readonly marketId: string;
  /** List the uploaded pictures (`storefront.slide.read`). */
  readonly browse: boolean;
  /** Upload one (`storefront.slide.edit`). */
  readonly upload: boolean;
}

export const pictureAccessOf = (
  permissionKeys: readonly string[],
  marketId: string,
): PopupPictureAccess => ({
  marketId,
  browse: permissionKeys.includes(SLIDE_READ_PERMISSION),
  upload: permissionKeys.includes(SLIDE_EDIT_PERMISSION),
});

/** A popup that buyers can see now or will see when its window opens. */
export const isServed = (status: PopupStatus): boolean =>
  status === 'live' || status === 'scheduled';

/** The version the editor shows: the draft when there is one, else the live version. */
export const currentVersion = (popup: PopupDetail): PopupVersion | null =>
  popup.draft ?? popup.live;
