// Answers of the admin category read routes (apps/api category-admin.dto.ts) and the facts the
// page keeps about them. Names are text an admin entered: rendered as plain text only.

import type { TaxCategory } from '../shared/tax-category-options.ts';

export const READ_PERMISSION = 'catalog.category-tree.view';
export const EDIT_PERMISSION = 'catalog.category-tree.edit';
export const RESTRUCTURE_PERMISSION = 'catalog.category-tree.restructure';
/** The tax rule of a category, and a move that changes inherited tax (protected; ADR-0073). */
export const TAX_PERMISSION = 'catalog.category-tax.manage';
/** The two-step action whose code covers one tax draft. */
export const TAX_STEP_UP_ACTION = 'catalog.category-tax.change';
export const CATEGORIES_PATH = '/catalog/categories';
export const API_CATEGORIES = 'catalog/admin/categories';

export type CategoryStatus = 'active' | 'hidden' | 'merged' | 'archived';
export const STATUS_FILTERS = ['all', 'active', 'hidden', 'merged', 'archived'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export interface CategoryName {
  readonly locale: string;
  readonly name: string;
}

export interface CategoryCounts {
  /** Live products in the subtree (published, with a listed Offer). */
  readonly liveProducts: number;
  /** Live products that name this category itself. */
  readonly liveProductsDirect: number;
  /** Non-deleted Offers on the products of the subtree. */
  readonly offers: number;
}

export interface CategoryRow {
  readonly id: string;
  readonly parentId: string | null;
  readonly slug: string;
  readonly status: CategoryStatus;
  readonly mergedIntoId: string | null;
  readonly names: readonly CategoryName[];
  /** 0 for a department. */
  readonly depth: number;
  readonly position: number;
  readonly version: number;
  readonly counts: CategoryCounts;
  /** The feature set the category uses (its own or inherited), or null: none up the tree. */
  readonly featureSetId: string | null;
  readonly featureSetCode: string | null;
  /** The ancestor that owns the set; null when the category has none or sets it itself. */
  readonly featureSetFromCategoryId: string | null;
  readonly inherited: boolean;
}

export interface ActionAnswer {
  readonly allowed: boolean;
  readonly denial?: string;
  /** What the denial names (a count, a limit, the missing keys), when the API gives it. */
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface TreeBody {
  readonly treeVersion: number;
  readonly defaultLocale: string;
  readonly supportedLocales: readonly string[];
  readonly requiredLocales: readonly string[];
  /** The Market's deepest category level (a department is level 1); absent from an older server. */
  readonly maxDepth?: number;
  /** False when the counts hit their time bound: they are then "at least". */
  readonly complete: boolean;
  /** Depth first, siblings in order. */
  readonly categories: readonly CategoryRow[];
  readonly actions: Readonly<Record<string, ActionAnswer>>;
  /** Whether a create or reorder is reviewed (and a discard, merge or archive waits for approval). */
  readonly review?: CatalogueReview;
}

export interface PathEntry {
  readonly id: string;
  readonly slug: string;
  readonly name: string | null;
}

export interface Revision {
  readonly revisionNo: number;
  readonly changeKind: string;
  readonly authorKind: 'seed' | 'admin';
  readonly authorAccountId: string | null;
  readonly parentId: string | null;
  readonly names: readonly CategoryName[];
  readonly createdAt: string;
}

/** What the edit form starts from (apps/api CategoryEditDetailsBody). */
export interface EditDetails {
  readonly texts: readonly {
    readonly locale: string;
    readonly name: string;
    readonly shortDescription: string | null;
    readonly keywords: readonly string[];
  }[];
  readonly seo: {
    readonly title: string | null;
    readonly description: string | null;
    readonly noindex: boolean;
  };
  readonly showInMenu: boolean;
  readonly imageId: string | null;
  readonly hiddenById: string | null;
}

/** The answer of every category write (apps/api CategoryWriteWrapBody). */
/** Whether an edit is reviewed in this Market (Admin Inbox > System requests, area catalogue). */
export interface CatalogueReview {
  readonly reviewed: boolean;
  readonly risk: string;
}

export interface WriteWrap {
  /** The review a details save opened (Admin Inbox > System requests); absent or null when none. */
  readonly request?: { readonly id: string; readonly number: number } | null;
  readonly category: {
    readonly id: string;
    readonly slug: string;
    readonly status: string;
    readonly version: number;
    readonly revisionNo: number;
    readonly treeVersion: number;
  };
}

/** The answer of the image writes (apps/api CategoryImageWriteBody). */
export interface ImageWrite extends WriteWrap {
  readonly image: {
    readonly imageId: string;
    readonly width: number;
    readonly height: number;
  } | null;
}

/** One age rule of a category (apps/api CategoryAgeRuleBody); a null region is the whole Market. */
export interface AgeRule {
  readonly regionCode: string | null;
  readonly minimumAge: number;
  readonly categoryId: string;
  readonly inherited: boolean;
}

/** The age rules of a category (apps/api CategoryAgeRulesBody). */
export interface AgeRulesBody {
  readonly categoryId: string;
  readonly regions: readonly string[];
  readonly own: readonly AgeRule[];
  readonly effective: readonly AgeRule[];
}

/** The allergens of a category preset (apps/api CategoryAllergenPresetListBody). */
export interface AllergenPresetLists {
  readonly contains: readonly string[];
  readonly mayContain: readonly string[];
}

/** The allergen preset of a category (apps/api CategoryAllergenPresetBody). */
export interface AllergenPresetBody {
  readonly categoryId: string;
  readonly offered: readonly string[];
  /** Shortcut groups (Tree nuts) with the members the Market offers; each member is stored alone. */
  readonly groups?: Readonly<Record<string, readonly string[]>>;
  readonly own: AllergenPresetLists;
  readonly effective:
    (AllergenPresetLists & { readonly categoryId: string; readonly inherited: boolean }) | null;
}

export type TaxRuleChoice = 'tax-category' | 'seller-chooses' | 'parent';

/** A starting tax and the category that sets it; a null code: the seller must choose. */
export interface TaxValue {
  readonly taxCategoryCode: string | null;
  /** Null: no category on the way up has a rule. */
  readonly sourceCategoryId: string | null;
}

/** The tax rule of a category (apps/api CategoryTaxRuleBody). */
export interface TaxRuleBody {
  readonly categoryId: string;
  /** The tree version a change must name. */
  readonly treeVersion: number;
  readonly offered: readonly TaxCategory[];
  readonly own: {
    readonly choice: TaxRuleChoice;
    readonly taxCategoryCode: string | null;
    /** 0 when the category never had a rule. */
    readonly version: number;
  };
  /** What "Use parent category" gives; null for a department. */
  readonly parent: TaxValue | null;
  readonly effective: TaxValue;
  /** Live categories below it that follow it. */
  readonly followers: number;
  /** Published products of the category and its followers, by the tax they carry now. */
  readonly products: readonly { readonly taxCategoryCode: string; readonly products: number }[];
}

/** What a tax change or a move does to the starting tax (apps/api CategoryTaxEffectBody). */
export interface TaxEffect {
  readonly categoriesChanged: number;
  /** The first 50. */
  readonly changes: readonly {
    readonly categoryId: string;
    readonly from: string | null;
    readonly to: string | null;
  }[];
  readonly productsDiffer: number;
}

/** A stored draft and the `subject` its two-step code is asked for. */
export interface TaxDraftBody extends TaxEffect {
  readonly draftId: string;
  readonly subject: string;
  readonly expiresAt: string;
}

export interface TaxRuleVersion {
  readonly version: number;
  readonly choice: TaxRuleChoice;
  readonly taxCategoryCode: string | null;
  readonly reason: string;
  readonly at: string;
  readonly by: { readonly kind: string; readonly displayName: string | null };
}

export interface TaxRuleHistoryBody {
  readonly items: readonly TaxRuleVersion[];
  readonly next: number | null;
}

/** The ages a rule may name (apps/api AGE_RULE_MINIMUMS). */
export const AGE_MINIMUMS = [16, 18, 21] as const;

/** The path of one rendition of a category's current image, through the panel's relay. */
export function categoryImagePath(
  categoryId: string,
  imageId: string,
  size: 'thumb' | 'medium',
): string {
  return `/api/${API_CATEGORIES}/${categoryId}/images/${imageId}/${size}`;
}

export const NAME_MAX = 120;
export const SHORT_DESCRIPTION_MAX = 300;
export const KEYWORDS_MAX = 20;
export const KEYWORD_MAX = 40;
export const SEO_TITLE_MAX = 60;
export const SEO_DESCRIPTION_MAX = 160;
export const SLUG_MIN = 2;
export const SLUG_MAX = 80;

export interface DetailBody {
  readonly category: CategoryRow;
  readonly path: readonly PathEntry[];
  readonly requiredLocales: readonly string[];
  readonly missingLocales: readonly string[];
  readonly revisions: readonly Revision[];
  readonly complete: boolean;
  readonly actions: Readonly<Record<string, ActionAnswer>>;
  readonly details: EditDetails;
  /** The tree version a structural change of this category must name. */
  readonly treeVersion: number;
  /** Whether a details save is reviewed here: the form then asks for a note. */
  readonly review?: CatalogueReview;
}

/** The tabs of a category's own page (the pane beside the tree keeps `DETAIL_TABS`). */
export const PAGE_TABS = [
  'details',
  'attribute-links',
  'product-rules',
  'products',
  'history',
] as const;
export type PageTab = (typeof PAGE_TABS)[number];

export const DETAIL_TABS = ['details', 'attribute-links', 'products', 'history'] as const;
export type DetailTab = (typeof DETAIL_TABS)[number];

/** The tabs' names in the Help text. */
export const CATEGORY_TAB_HELP: Readonly<Record<DetailTab | PageTab, string>> = {
  details: 'Details',
  'attribute-links': 'Attribute links',
  'product-rules': 'Product rules',
  products: 'Products',
  history: 'History',
};

export interface ImpactBody {
  readonly products: number;
  readonly directProducts: number;
  readonly offers: number;
  readonly listedOffers: number;
  readonly offersWithActiveTag: number;
  readonly descendants: number;
  readonly complete: boolean;
  /** Present when a target was named: the products whose feature set would change. */
  readonly featureSetChanges?: number;
  /** A move with a target: what it changes of inherited tax; above 0 it needs a two-step code. */
  readonly tax?: TaxEffect;
  /** What the server alone knows will refuse the change (holders of the restructure key only). */
  readonly blockers?: readonly {
    readonly code: string;
    readonly details?: Record<string, unknown>;
  }[];
}

/** `POST .../move-products` (202): the job that was queued and the published products it will move. */
export interface MoveStarted {
  readonly jobId: string;
  readonly products: number;
}

export type MoveJobState = 'queued' | 'running' | 'done' | 'failed';

/** One job of `GET .../move-products`: ids, state and counts only (no reason, no seller). */
export interface MoveJob {
  readonly id: string;
  readonly sourceCategoryId: string;
  readonly targetCategoryId: string;
  readonly state: MoveJobState;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly total: number;
  readonly moved: number;
  readonly skipped: number;
  readonly failed: number;
}

export interface MoveProgressBody {
  /** The newest jobs of the category, newest first. */
  readonly jobs: readonly MoveJob[];
}
