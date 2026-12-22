import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { isActingAsSession } from '../acting-as';
import {
  CATALOG_CATEGORY_TREE_EDIT,
  CATALOG_CATEGORY_TREE_IMPORT,
  CATALOG_CATEGORY_TREE_RESTRUCTURE,
  CATALOG_PRODUCT_APPROVE,
} from '../../contracts/permissions';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { AdminCategoryRow, CategoryCounts } from '../../domain/category-admin-tree';
import type { CategoryName, CategoryStatus } from '../../domain/platform-category';

/** The time the counts of one answer may take before they are given as "at least" (catalog 9.2a). */
export const CATEGORY_COUNT_BUDGET_MS = 10_000;
/** The most revisions the detail lists. */
export const CATEGORY_HISTORY_LIMIT = 200;

/**
 * The locales a category must have a name in (plan section 8a, decision 13): the Market's default
 * locale plus every locale published for buyers. The buyer language registry does not exist on the
 * API yet, so only the default locale is required; this is the one seam to change when it lands.
 */
export function requiredCategoryLocales(
  market: MarketContext,
  policy: CatalogMarketPolicy,
): readonly string[] {
  return [policy.locales(market).default];
}

export interface ValidationFailure {
  readonly code: 'validation.failed';
  readonly fields: readonly { readonly path: string; readonly code: string }[];
}

export const invalid = (path: string, code: string): { ok: false; error: ValidationFailure } =>
  err({ code: 'validation.failed', fields: [{ path, code }] }) as {
    ok: false;
    error: ValidationFailure;
  };

export function categoryIdOf(raw: unknown): Result<Id<'Category'>, { code: 'category.not-found' }> {
  const parsed = typeof raw === 'string' ? parseId<'Category'>(raw) : null;
  if (parsed === null || !parsed.ok) return err({ code: 'category.not-found' });
  return ok(parsed.value);
}

export function closedInput(
  input: unknown,
  allowed: readonly string[],
): Result<Record<string, unknown>, ValidationFailure> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return invalid('body', 'type');
  }
  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record).sort()) {
    if (!allowed.includes(key)) return invalid(key.slice(0, 64), 'unknown');
  }
  return ok(record);
}

/**
 * Why an action is not allowed (catalog design 9.2a; the ID 8.6 pattern; category editor design
 * section 5). The access reasons come first, then the code the write itself would answer, so the
 * panel names the exact reason before the admin starts. Advisory: every write checks again.
 */
export type ActionDenial =
  | 'access.permission-missing'
  | 'access.acting-as-refused'
  | 'category.not-editable'
  | 'category.depth-exceeded'
  | 'category.already-hidden'
  | 'category.not-hidden'
  | 'category.parent-hidden'
  | 'category.required-locale-missing'
  | 'category.reorder-edge'
  | 'category.has-subcategories'
  | 'category.no-products'
  | 'category.move-in-progress'
  | 'category.not-discardable';

/** Why Discard is refused (`details.because`): Archive is then the way to retire it. */
export type DiscardBlock = 'not-hidden' | 'seeded' | 'shown' | 'has-subcategories' | 'has-products';

/** The result of one allowed-action check. `details` carries the numbers of a denial. */
export interface ActionAnswer {
  readonly allowed: boolean;
  readonly denial?: ActionDenial;
  readonly details?: {
    /** `access.permission-missing`: the permission keys the caller lacks. */
    readonly missing?: readonly string[];
    /** `category.depth-exceeded`: the Market's deepest level. */
    readonly max?: number;
    /** `category.parent-hidden`: the category to show first. */
    readonly parentId?: string;
    /** `category.required-locale-missing`: the required locales with no name. */
    readonly locales?: readonly string[];
    /** `category.has-subcategories`: live subcategories to move or archive first. */
    readonly count?: number;
    /** `category.not-discardable`: the first rule that keeps it. */
    readonly because?: DiscardBlock;
  };
}

export type ActionMap = Readonly<Record<string, ActionAnswer>>;

/** What the reads need of a key probe: its `execute` and nothing else. */
export interface AccessProbe {
  execute(context: CallContext, input: Record<string, never>): Promise<Result<unknown, unknown>>;
}

export interface CategoryActionProbes {
  readonly edit: AccessProbe;
  readonly restructure: AccessProbe;
  readonly importing: AccessProbe;
  /** `catalog.product.approve`, which "Move its products…" needs beside restructure. */
  readonly productApprove: AccessProbe;
}

const IMPORT_ACTIONS = ['platform-category.import', 'platform-category.export'] as const;

async function holds(probe: AccessProbe, context: CallContext): Promise<boolean> {
  const answer = await probe.execute(context, {});
  return answer.ok;
}

const denied = (denial: ActionDenial, details?: ActionAnswer['details']): ActionAnswer =>
  details === undefined ? { allowed: false, denial } : { allowed: false, denial, details };

const ALLOWED: ActionAnswer = { allowed: true };

/**
 * The page-level actions for the calling admin: create at the top, import and export. Each is
 * allowed when the caller holds the key (checked by the gate, through a probe) and is not in an
 * acting-as session. Advisory: every write checks again.
 */
export async function pageActions(
  context: CallContext,
  probes: CategoryActionProbes,
): Promise<ActionMap> {
  const actingAs = isActingAsSession(context.actor);
  const [canEdit, canImport] = await Promise.all([
    holds(probes.edit, context),
    holds(probes.importing, context),
  ]);
  const answer = (held: boolean, key: string): ActionAnswer => {
    if (!held) return denied('access.permission-missing', { missing: [key] });
    if (actingAs) return denied('access.acting-as-refused');
    return ALLOWED;
  };
  const actions: Record<string, ActionAnswer> = {
    'platform-category.create': answer(canEdit, CATALOG_CATEGORY_TREE_EDIT.key),
  };
  for (const code of IMPORT_ACTIONS) {
    actions[code] = answer(canImport, CATALOG_CATEGORY_TREE_IMPORT.key);
  }
  return actions;
}

/**
 * What the action map of one category is built from: its place in the tree and the facts only the
 * server reads (category editor design section 5). Read in the same read-only unit as the page.
 */
export interface CategoryActionFacts {
  readonly status: CategoryStatus;
  /** The category whose Hide cascaded to this one; null when hidden on its own or not hidden. */
  readonly hiddenById: string | null;
  readonly parentId: string | null;
  /** Null for a department. */
  readonly parentStatus: CategoryStatus | null;
  /** 1 for a department. */
  readonly level: number;
  /** The Market's deepest level (`maxCategoryDepth`). */
  readonly maxDepth: number;
  /** Live (active or hidden) children. */
  readonly liveChildren: number;
  /** Children in any status (a discarded category may have none at all). */
  readonly anyChildren: number;
  /** Live siblings, itself left out. */
  readonly liveSiblings: number;
  /** Required locales with no name. */
  readonly missingLocales: readonly string[];
  readonly createdByKind: 'seed' | 'admin';
  /** A `shown` revision exists. */
  readonly everShown: boolean;
  /** Product revisions of any status that name the category. */
  readonly productRevisions: number;
  /** Published products whose published revision names the category (what a move would move). */
  readonly directProducts: number;
  /** A "Move products" job of this category is queued or running. */
  readonly moveInProgress: boolean;
}

/** The first rule that keeps a category from being discarded, or null when it can be. */
export function discardBlock(facts: CategoryActionFacts): DiscardBlock | null {
  if (facts.status !== 'hidden') return 'not-hidden';
  if (facts.createdByKind !== 'admin') return 'seeded';
  if (facts.everShown) return 'shown';
  if (facts.anyChildren > 0) return 'has-subcategories';
  if (facts.productRevisions > 0) return 'has-products';
  return null;
}

/**
 * The actions of one category for the calling admin, each with the exact reason it is refused
 * (category editor design section 5): first a missing key (`details.missing` names it; "Move its
 * products…" needs `catalog.product.approve` too), then an acting-as session, then the state code
 * the write itself answers. Only merged and archived categories are out of reach
 * (`category.not-editable`): a hidden one is edited, moved and shown like the use cases allow.
 * Certificate rules and other blockers of a move, merge or archive are in the impact read, which
 * knows the target. Advisory: every write checks again.
 */
export async function categoryActions(
  context: CallContext,
  probes: CategoryActionProbes,
  facts: CategoryActionFacts,
): Promise<ActionMap> {
  const actingAs = isActingAsSession(context.actor);
  const [canEdit, canRestructure, canApprove] = await Promise.all([
    holds(probes.edit, context),
    holds(probes.restructure, context),
    holds(probes.productApprove, context),
  ]);
  const live = facts.status === 'active' || facts.status === 'hidden';
  const gate = (missing: readonly string[], state: () => ActionAnswer): ActionAnswer => {
    if (missing.length > 0) return denied('access.permission-missing', { missing });
    if (actingAs) return denied('access.acting-as-refused');
    if (!live) return denied('category.not-editable');
    return state();
  };
  const edit = canEdit ? [] : [CATALOG_CATEGORY_TREE_EDIT.key];
  const restructure = canRestructure ? [] : [CATALOG_CATEGORY_TREE_RESTRUCTURE.key];
  const moveProducts = [...restructure, ...(canApprove ? [] : [CATALOG_PRODUCT_APPROVE.key])];

  const discardable = discardBlock(facts);
  return {
    'platform-category.create-child': gate(edit, () =>
      facts.level + 1 > facts.maxDepth
        ? denied('category.depth-exceeded', { max: facts.maxDepth })
        : ALLOWED,
    ),
    'platform-category.rename': gate(edit, () => ALLOWED),
    'platform-category.change-slug': gate(edit, () => ALLOWED),
    'platform-category.reorder': gate(edit, () =>
      facts.liveSiblings === 0 ? denied('category.reorder-edge') : ALLOWED,
    ),
    'platform-category.hide': gate(edit, () =>
      facts.status === 'hidden' ? denied('category.already-hidden') : ALLOWED,
    ),
    'platform-category.show': gate(edit, () => {
      if (facts.status === 'active') return denied('category.not-hidden');
      if (facts.hiddenById !== null) {
        return denied('category.parent-hidden', { parentId: facts.hiddenById });
      }
      if (facts.parentId !== null && facts.parentStatus !== 'active') {
        return denied('category.parent-hidden', { parentId: facts.parentId });
      }
      if (facts.missingLocales.length > 0) {
        return denied('category.required-locale-missing', { locales: facts.missingLocales });
      }
      return ALLOWED;
    }),
    'platform-category.discard': gate(edit, () =>
      discardable === null ? ALLOWED : denied('category.not-discardable', { because: discardable }),
    ),
    'platform-category.move': gate(restructure, () => ALLOWED),
    'platform-category.merge': gate(restructure, () => ALLOWED),
    'platform-category.archive': gate(restructure, () =>
      facts.liveChildren > 0
        ? denied('category.has-subcategories', { count: facts.liveChildren })
        : ALLOWED,
    ),
    'platform-category.move-products': gate(moveProducts, () => {
      if (facts.directProducts === 0) return denied('category.no-products');
      if (facts.moveInProgress) return denied('category.move-in-progress');
      return ALLOWED;
    }),
  };
}

/** A category row as the admin routes show it. */
export interface CategoryRowView {
  readonly id: string;
  readonly parentId: string | null;
  readonly slug: string;
  readonly status: CategoryStatus;
  readonly mergedIntoId: string | null;
  readonly names: readonly CategoryName[];
  readonly depth: number;
  readonly position: number;
  readonly showInMenu: boolean;
  readonly version: number;
  readonly counts: CategoryCounts;
}

export const rowViewOf = (row: AdminCategoryRow): CategoryRowView => ({
  id: row.id,
  parentId: row.parentId,
  slug: row.slug,
  status: row.status,
  mergedIntoId: row.mergedIntoId,
  names: row.names,
  depth: row.depth,
  position: row.position,
  showInMenu: row.showInMenu,
  version: row.version,
  counts: row.counts,
});
