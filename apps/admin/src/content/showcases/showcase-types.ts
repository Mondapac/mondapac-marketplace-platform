// The showcases as the admin panel reads them (apps/api storefront module:
// admin-showcase.controller.ts, showcase.dto.ts and domain/showcases.ts). The permission keys,
// paths and closed lists of the screens live here, once.

export const SHOWCASE_READ_PERMISSION = 'storefront.showcase.read';
export const SHOWCASE_EDIT_PERMISSION = 'storefront.showcase.edit';
export const SHOWCASE_PAUSE_PERMISSION = 'storefront.showcase.pause';
export const SHOWCASE_PUBLISH_PERMISSION = 'storefront.showcase.publish';

export const SHOWCASES_API_PATH = 'storefront/admin/showcases';
export const SHOWCASES_PATH = '/content/showcases';
/** The saved-filter key of the list in the shared registry. */
export const SHOWCASES_SAVED_KEY = 'admin.storefront.showcases';
/**
 * The showcase page (edit, preview, translations, add to page) comes with phase 2 PR 2. Until then
 * the list shows no link to it and no New showcase button, so no control leads to a missing page.
 */
export const SHOWCASE_PAGE_READY = false;
export const showcasePath = (showcaseId: string): string => `${SHOWCASES_PATH}/${showcaseId}`;

/** The commands of a showcase, each a POST on `storefront/admin/showcases/:id/<command>`. */
export type ShowcaseCommand = 'publish' | 'pause' | 'resume' | 'archive' | 'duplicate';
export const commandPath = (showcaseId: string, command: ShowcaseCommand): string =>
  `${SHOWCASES_API_PATH}/${showcaseId}/${command}`;
export const detailPath = (showcaseId: string): string => `${SHOWCASES_API_PATH}/${showcaseId}`;

export const SHOWCASE_CONTENTS = ['product', 'brand', 'category'] as const;
export type ShowcaseContent = (typeof SHOWCASE_CONTENTS)[number];
/**
 * What a new showcase can show for now. Brand and category showcases open for choice once their
 * preview and buyer read are built (phase 1 step 3 part 2), so no admin makes one that cannot be
 * previewed or shown.
 */
export const CREATABLE_CONTENTS: readonly ShowcaseContent[] = ['product'];
export const SHOWCASE_LAYOUTS = [
  'carousel',
  'grid',
  'ranked-list',
  'deal-band',
  'tile-row',
] as const;
export type ShowcaseLayout = (typeof SHOWCASE_LAYOUTS)[number];
export const USED_FILTERS = ['used', 'unused'] as const;

/** The status an admin sees (the API derives scheduled and ended from the window and the clock). */
export const SHOWCASE_STATUSES = [
  'draft',
  'scheduled',
  'live',
  'paused',
  'ended',
  'archived',
] as const;
export type ShowcaseStatus = (typeof SHOWCASE_STATUSES)[number];
export const isKnownStatus = (value: string): value is ShowcaseStatus =>
  (SHOWCASE_STATUSES as readonly string[]).includes(value);
export const isKnownContent = (value: string): value is ShowcaseContent =>
  (SHOWCASE_CONTENTS as readonly string[]).includes(value);
export const isKnownLayout = (value: string): value is ShowcaseLayout =>
  (SHOWCASE_LAYOUTS as readonly string[]).includes(value);

export const NAME_MAX = 80;

/** A row of `GET storefront/admin/showcases`. */
export interface ShowcaseSummary {
  readonly id: string;
  readonly content: ShowcaseContent;
  readonly internalName: string;
  readonly status: ShowcaseStatus;
  readonly startsAt: string | null;
  readonly endsAt: string | null;
  readonly hasDraft: boolean;
  readonly updatedAt: string;
  readonly layout: ShowcaseLayout | null;
  readonly sourceKind: string | null;
  /** Pages whose published version shows it, and pages whose draft holds it. */
  readonly publishedPages: number;
  readonly draftPages: number;
}

export interface ShowcaseCheck {
  readonly code: string;
  readonly severity: 'block' | 'warn';
  readonly path: string;
}

export interface ShowcaseVersion {
  readonly id: string;
  readonly versionNo: number;
  readonly updatedAt: string;
  readonly publishedAt: string | null;
}

/** `GET storefront/admin/showcases/:id` and the answer of create and every command (the parts used here). */
export interface ShowcaseDetail {
  readonly id: string;
  readonly content: ShowcaseContent;
  readonly internalName: string;
  readonly status: ShowcaseStatus;
  readonly hasDraft: boolean;
  readonly draft: ShowcaseVersion | null;
  readonly live: ShowcaseVersion | null;
  readonly checks: readonly ShowcaseCheck[];
  readonly usedOn: readonly { readonly pageId: string; readonly state: 'draft' | 'published' }[];
}

/** What the signed-in admin may do with showcases; each control is absent without its key. */
export interface ShowcaseGates {
  readonly edit: boolean;
  readonly pause: boolean;
  readonly publish: boolean;
}

export const gatesOf = (permissionKeys: readonly string[]): ShowcaseGates => ({
  edit: permissionKeys.includes(SHOWCASE_EDIT_PERMISSION),
  pause: permissionKeys.includes(SHOWCASE_PAUSE_PERMISSION),
  publish: permissionKeys.includes(SHOWCASE_PUBLISH_PERMISSION),
});

/** A showcase that buyers can see now or will see when its window opens. */
export const isServed = (status: ShowcaseStatus): boolean =>
  status === 'live' || status === 'scheduled';
