// Answers of the admin business-activity routes (apps/api business-activity.dto.ts) and the
// limits of their fields. Text is what an admin typed: rendered as plain text only.

export const READ_PERMISSION = 'catalog.business-activity.read';
export const EDIT_PERMISSION = 'catalog.business-activity.edit';
export const ACTIVITIES_PATH = '/catalog/business-activities';
export const API_ACTIVITIES = 'catalog/admin/business-activities';
export const API_CATEGORIES = 'catalog/categories';
export const PAGE_SIZE = 25;
export const NAME_MAX = 80;
export const DESCRIPTION_MAX = 300;
export const CODE_MAX = 40;
export const CATEGORIES_MAX = 100;
/** The review checklist (phase 5): at most 10 items of 1 to 120 characters. */
export const CHECKLIST_MAX = 10;
export const CHECKLIST_ITEM_MAX = 120;
/** Activities reach level 1 and level 2 of the category tree (depth 0 and 1). */
export const CATEGORY_MAX_DEPTH = 1;

export type ActivityStatus = 'active' | 'inactive';
export const STATUS_FILTERS = ['active', 'inactive'] as const;
export type StatusFilter = 'all' | ActivityStatus;

export interface ActivityRow {
  readonly id: string;
  readonly code: string;
  readonly status: ActivityStatus;
  /** The name by locale; the Market default locale is always present. */
  readonly names: Readonly<Record<string, string>>;
  readonly description: string | null;
  readonly categoryIds: readonly string[];
  /** What a reviewer ticks when approving a seller, or a seller's first Offer (phase 5). */
  readonly reviewChecklist?: readonly ChecklistItem[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
}

/** One review checklist item: its id stays while the text changes. */
export interface ChecklistItem {
  readonly id: string;
  readonly text: string;
}

/** What the list adds to a row: category names and the sellers' and products' counts. */
export interface ActivityListExtras {
  /** A name is null when it could not be read. */
  readonly categories: readonly { readonly id: string; readonly name: string | null }[];
  /** Null when the count could not be read. */
  readonly sellerCount: number | null;
  readonly mainSellerCount: number | null;
  readonly productCount: number | null;
}

/** The answer of POST `.../bulk/<action>`: one result per activity asked. */
export interface BulkResult {
  readonly action: 'activate' | 'deactivate' | 'delete';
  readonly results: readonly {
    readonly id: string;
    readonly ok: boolean;
    readonly code?: string;
    readonly fields?: readonly { readonly path: string; readonly code: string }[];
  }[];
}

/** The answer of GET `.../:id/impact`. */
export interface ImpactBody {
  readonly impact: {
    readonly sellerCount: number | null;
    readonly mainSellerCount: number | null;
    readonly productCount: number | null;
    readonly replacementRequired: boolean;
  };
}

export interface Locales {
  readonly default: string;
  readonly supported: readonly string[];
}

export interface ActivityPage {
  readonly items: readonly ActivityRow[];
  readonly nextAfterId: string | null;
  readonly locales: Locales;
}

export interface ActivityWrap {
  readonly activity: ActivityRow;
}

/** GET catalog/categories: the public tree, depth first. */
export interface CategoryTree {
  readonly categories: readonly {
    readonly id: string;
    readonly name: string;
    readonly depth: number;
  }[];
}

/** The activity page of one activity, or of a new one. */
export const activityPath = (id: string): string => `${ACTIVITIES_PATH}/${encodeURIComponent(id)}`;
export const NEW_ACTIVITY_PATH = `${ACTIVITIES_PATH}/new`;

/** One branch an activity may link (GET `.../category-tree`): a live category on level 1 or 2. */
export interface ActivityBranch {
  readonly id: string;
  readonly parentId: string | null;
  /** 0 for a department, 1 for a category under it. */
  readonly depth: number;
  readonly name: string;
  /** Live categories below it, at any depth. */
  readonly categoryCount: number;
  /** Published products at or below it. */
  readonly publishedProducts: number;
}

/** The answer of GET `.../category-tree`. */
export interface BranchTreeBody {
  readonly branches: readonly ActivityBranch[];
  readonly locales: Locales;
}

/** The answer of GET `.../reach`. */
export interface ReachBody {
  readonly reach: {
    readonly departments: number;
    readonly categories: number;
    readonly productCategories: number;
    readonly publishedProducts: number;
    readonly platformProducts: number;
  };
  /** What the change takes from the saved activity; null when nothing. */
  readonly removed: {
    readonly categories: number;
    readonly publishedProducts: number;
    /** Null when the sellers could not be counted. */
    readonly sellerCount: number | null;
    readonly mainSellerCount: number | null;
  } | null;
}

export type RevisionAction =
  'baseline' | 'created' | 'edited' | 'activated' | 'deactivated' | 'deleted';

/** One change of a revision (GET `.../:id/revisions`). Values are raw: the page words them. */
export type ActivityChange =
  | {
      readonly group: 'settings';
      readonly field: 'status' | 'description';
      readonly before: string | null;
      readonly after: string | null;
    }
  | {
      readonly group: 'added' | 'removed';
      readonly field: 'category';
      readonly categoryId: string;
      /** Null when the category is no longer live. */
      readonly categoryName: string | null;
    }
  | {
      readonly group: 'added' | 'removed' | 'changed';
      readonly field: 'checklist-item';
      readonly itemId: string;
      /** Null when added (before) or removed (after). */
      readonly before: string | null;
      readonly after: string | null;
    }
  | {
      readonly group: 'translations';
      readonly field: 'name';
      readonly locale: string;
      readonly before: string | null;
      readonly after: string | null;
    };

export interface ActivityRevision {
  readonly no: number;
  readonly action: RevisionAction;
  readonly at: string;
  readonly by: {
    readonly kind: 'member' | 'platform' | 'system';
    readonly displayName: string | null;
  };
  readonly reason: string | null;
  readonly changes: readonly ActivityChange[];
}

/** The answer of GET `.../:id/revisions`. */
export interface RevisionPage {
  readonly items: readonly ActivityRevision[];
  readonly next: number | null;
}
