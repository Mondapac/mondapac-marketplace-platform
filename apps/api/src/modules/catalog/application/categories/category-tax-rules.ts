import { err, ok, parseId } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  MarketContext,
  Result,
} from '@mondapac/shared-kernel';
import { secondAdminIssue } from '../../../settings';
import type { TaxSecondAdmin } from '../ports/tax-second-admin';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { ConsumedStepUp, StepUpProofConsumer } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_CATEGORY_TAX_STEP_UP } from '../../contracts/step-up';
import { isEditable, type EditableCategory } from '../../domain/category-edit';
import {
  effectiveTaxRule,
  taxChainOf,
  taxDefaultsOf,
  taxDraftSubject,
  taxRuleOrParent,
  taxRuleScope,
  TAX_DRAFT_MINUTES,
  type CategoryTaxRule,
  type EffectiveTaxRule,
  type InheritedTaxChange,
  type TaxDefaultOf,
  type TaxRuleValue,
} from '../../domain/category-tax-rule';
import { mergedInto } from '../../domain/category-restructure';
import { MAX_TREE_NODES } from '../../domain/category-tree';
import type { CatalogMarketPolicy, TaxCategoryOption } from '../ports/catalog-market-policy';
import type { CategoryTreeReader } from '../ports/category-tree.reader';
import type { CategoryEditStore } from '../ports/category-edit.store';
import type { PlatformCategoryRepository } from '../ports/platform-category.repository';
import type {
  CategoryTaxDraft,
  CategoryTaxRuleStore,
  ProductsByTaxCategory,
} from '../ports/category-tax-rule.store';
import type { CategoryWriteFailure } from './category-editor';

/**
 * The tax rule of a category (ADR-0073 decision 8; tax section PR 1.3), shared by its use cases and
 * by the category move.
 *
 * A change is confirmed in two steps (decision 10.1): the admin's choice is stored as a draft on
 * the tree version they saw, a two-step code is given for that draft and version, and the change
 * spends the code in its own unit. Every rule change raises the tree version, as a structural
 * write does: any other change of the tree or of a rule since then makes the draft stale, so the
 * code never covers an effect the admin did not see.
 */

/** The code could not be spent: none was given for this draft, or the second factor is missing. */
export type TaxStepUpFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    };

/** A second admin is required, and a tax change of a category has no step for one yet. */
export type TaxSecondAdminMissing = { readonly code: 'tax.second-admin-no-step' };

export type CategoryTaxFailure =
  | CategoryWriteFailure
  | TaxStepUpFailure
  | TaxSecondAdminMissing
  | { readonly code: 'category.parent-not-found' }
  | { readonly code: 'category.tax-rule-unchanged' }
  /** The draft is unknown, used, too old or another admin's. */
  | { readonly code: 'category.tax-draft-not-found' };

export interface CategoryTaxDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly store: Pick<CategoryEditStore, 'loadAll'>;
  readonly categories: Pick<PlatformCategoryRepository, 'treeVersion' | 'bumpTreeVersion'>;
  readonly taxRules: CategoryTaxRuleStore;
  readonly policy: Pick<CatalogMarketPolicy, 'taxCategories' | 'taxCategoryCodes'>;
  readonly clock: Clock;
}

export interface CategoryTaxDraftDependencies extends CategoryTaxDependencies {
  readonly ids: IdGenerator;
  readonly secondAdmin: TaxSecondAdmin;
}

export interface CategoryTaxWriteDependencies extends CategoryTaxDependencies {
  readonly stepUp: StepUpProofConsumer;
  readonly secondAdmin: TaxSecondAdmin;
  readonly audit: AuditWriter;
}

/**
 * While a second admin is required, a tax change of a category is refused: the admin who prepares it is
 * the one who confirms it (ADR-0073 decision 10.2). Read before the unit (units do not nest).
 */
export async function secondAdminMissing(
  deps: { readonly secondAdmin: TaxSecondAdmin },
  context: CallContext,
  accountId: Id<'Account'>,
): Promise<boolean> {
  return secondAdminIssue(await deps.secondAdmin.rule(context), accountId, null) !== null;
}

/** The value a category gives or inherits, for the panel: null code is "the seller must choose". */
export interface TaxValueView {
  readonly taxCategoryCode: string | null;
  /** The category that holds the rule; null: none on the way up ("not set"). */
  readonly sourceCategoryId: string | null;
}

/** What the category page shows. */
export interface CategoryTaxRuleView {
  readonly categoryId: string;
  /** The tree version a change must name. */
  readonly treeVersion: number;
  /** The Market's tax categories, in its order, with the message key each is shown by. */
  readonly offered: readonly TaxCategoryOption[];
  /** What the category says itself; `parent` when it never had a rule (`version` 0). */
  readonly own: TaxRuleValue & { readonly version: number };
  /** The value "Use parent category" gives; null for a department. */
  readonly parent: TaxValueView | null;
  readonly effective: TaxValueView;
  /** The live categories below it that follow it. */
  readonly followers: number;
  /** Published products that start from this value, by the tax category they carry now. */
  readonly products: readonly ProductsByTaxCategory[];
}

const taxViewOf = (value: EffectiveTaxRule): TaxValueView => ({
  taxCategoryCode: value.taxCategoryCode,
  sourceCategoryId: value.sourceCategoryId,
});

/** The tree and its tax rules as one unit read them. */
export interface TaxTree {
  readonly nodes: readonly EditableCategory[];
  readonly rules: ReadonlyMap<string, CategoryTaxRule>;
}

export const rulesById = (
  rules: readonly CategoryTaxRule[],
): ReadonlyMap<string, CategoryTaxRule> => new Map(rules.map((rule) => [rule.categoryId, rule]));

/** Null when the tree is too large to read. */
export async function readTaxTree(
  deps: Pick<CategoryTaxDependencies, 'store'> & {
    readonly taxRules: Pick<CategoryTaxRuleStore, 'all'>;
  },
  market: MarketContext,
): Promise<TaxTree | null> {
  const nodes = await deps.store.loadAll(market, MAX_TREE_NODES + 1);
  if (nodes.length > MAX_TREE_NODES) return null;
  return { nodes, rules: rulesById(await deps.taxRules.all(market)) };
}

/** What tells the starting tax category of any category, in the open unit (tax section PR 1.4). */
export interface TaxDefaultsDependencies {
  readonly treeReader: Pick<CategoryTreeReader, 'nodes'>;
  readonly taxRules: Pick<CategoryTaxRuleStore, 'all'>;
  readonly policy: Pick<CatalogMarketPolicy, 'taxCategoryCodes'>;
}

/** Null when the tree is too large to read: the caller answers unavailable, never "no value". */
export async function readTaxDefaults(
  deps: TaxDefaultsDependencies,
  market: MarketContext,
): Promise<TaxDefaultOf | null> {
  const nodes = await deps.treeReader.nodes(market, MAX_TREE_NODES + 1);
  if (nodes.length > MAX_TREE_NODES) return null;
  const rules = rulesById(await deps.taxRules.all(market));
  return taxDefaultsOf(nodes, rules, deps.policy.taxCategoryCodes(market));
}

/** The page's view of one category, in the open unit. */
export async function taxRuleView(
  deps: Pick<CategoryTaxDependencies, 'taxRules' | 'policy'>,
  market: MarketContext,
  tree: TaxTree,
  treeVersion: number,
  category: EditableCategory,
): Promise<CategoryTaxRuleView> {
  const { nodes, rules } = tree;
  const offered = deps.policy.taxCategories(market);
  const codes = deps.policy.taxCategoryCodes(market);
  const parents = new Map<string, Id<'Category'> | null>(
    nodes.map((node) => [node.id, node.parentId]),
  );
  const chain = taxChainOf((id) => parents.get(id) ?? null, category.id);
  const scope = taxRuleScope(nodes, rules, category.id);
  const own = rules.get(category.id);
  return {
    categoryId: category.id,
    treeVersion,
    offered,
    own: { ...valueOf(taxRuleOrParent(own)), version: own?.version ?? 0 },
    parent:
      category.parentId === null ? null : taxViewOf(effectiveTaxRule(chain.slice(1), rules, codes)),
    effective: taxViewOf(effectiveTaxRule(chain, rules, codes)),
    followers: scope.live.length - 1,
    products: await deps.taxRules.productsByTaxCategory(market, scope.withMerged),
  };
}

export const valueOf = (rule: TaxRuleValue): TaxRuleValue => ({
  choice: rule.choice,
  taxCategoryCode: rule.taxCategoryCode,
});

/**
 * How many published products of the changed categories carry another tax category than the one
 * they would start with now. None differs from "the seller must choose". Nothing changes them.
 */
export async function productsThatWillDiffer(
  deps: Pick<CategoryTaxDependencies, 'taxRules'>,
  market: MarketContext,
  nodes: readonly EditableCategory[],
  changes: readonly InheritedTaxChange[],
): Promise<number> {
  const byTarget = new Map<string, Id<'Category'>[]>();
  for (const { categoryId, to } of changes) {
    if (to === null) continue;
    const list = byTarget.get(to);
    if (list === undefined) byTarget.set(to, [categoryId]);
    else list.push(categoryId);
  }
  let total = 0;
  for (const [to, ids] of byTarget) {
    const found = await deps.taxRules.productsByTaxCategory(market, [
      ...ids,
      ...mergedInto(nodes, ids),
    ]);
    for (const group of found) if (group.taxCategoryCode !== to) total += group.products;
  }
  return total;
}

/** The most changed categories an answer lists; `categoriesChanged` is always the full number. */
export const TAX_CHANGES_SHOWN = 50;

/** What a rule change or a move does to the starting tax, before it is confirmed. */
export interface TaxEffectView {
  /** The live categories whose starting value changes. */
  readonly categoriesChanged: number;
  /** The first {@link TAX_CHANGES_SHOWN} of them, in tree order. */
  readonly changes: readonly {
    readonly categoryId: string;
    readonly from: string | null;
    readonly to: string | null;
  }[];
  /** Published products there that will carry another tax category than the new value. */
  readonly productsDiffer: number;
}

export async function taxEffectView(
  deps: Pick<CategoryTaxDependencies, 'taxRules'>,
  market: MarketContext,
  nodes: readonly EditableCategory[],
  changes: readonly InheritedTaxChange[],
): Promise<TaxEffectView> {
  return {
    categoriesChanged: changes.length,
    changes: changes.slice(0, TAX_CHANGES_SHOWN).map(({ categoryId, from, to }) => ({
      categoryId,
      from,
      to,
    })),
    productsDiffer: await productsThatWillDiffer(deps, market, nodes, changes),
  };
}

/** A stored draft, what it will do, and what the two-step code must be asked for. */
export interface TaxDraftView extends TaxEffectView {
  readonly draftId: string;
  /** The `subject` of the two-step code (action `catalog.category-tax.change`). */
  readonly subject: string;
  readonly expiresAt: string;
}

/** Stores the draft in the open unit and answers it with its effect. */
export async function storeTaxDraft(
  deps: CategoryTaxDraftDependencies,
  market: MarketContext,
  draft: CategoryTaxDraft,
  nodes: readonly EditableCategory[],
  changes: readonly InheritedTaxChange[],
): Promise<TaxDraftView> {
  const lifetime = { minutes: TAX_DRAFT_MINUTES };
  await deps.taxRules.addDraft(market, draft, draft.createdAt.subtract(lifetime));
  return {
    draftId: draft.id,
    subject: taxDraftSubject(draft),
    expiresAt: draft.createdAt.add(lifetime).toString(),
    ...(await taxEffectView(deps, market, nodes, changes)),
  };
}

export function taxDraftIdOf(
  raw: unknown,
): Result<Id<'CategoryTaxDraft'>, { readonly code: 'category.tax-draft-not-found' }> {
  const parsed = typeof raw === 'string' ? parseId<'CategoryTaxDraft'>(raw) : null;
  if (parsed === null || !parsed.ok) return err({ code: 'category.tax-draft-not-found' });
  return ok(parsed.value);
}

/** The account's own draft of this kind for this category, if it is not too old. */
export async function openTaxDraft<K extends CategoryTaxDraft['kind']>(
  deps: Pick<CategoryTaxDependencies, 'taxRules' | 'clock'>,
  market: MarketContext,
  asked: {
    readonly id: Id<'CategoryTaxDraft'>;
    readonly kind: K;
    readonly categoryId: Id<'Category'>;
    readonly accountId: Id<'Account'>;
  },
): Promise<Extract<CategoryTaxDraft, { kind: K }> | null> {
  const draft = await deps.taxRules.draft(market, asked.id, asked.accountId);
  if (draft === null || draft.kind !== asked.kind || draft.categoryId !== asked.categoryId) {
    return null;
  }
  const oldest = deps.clock.now().subtract({ minutes: TAX_DRAFT_MINUTES });
  if (draft.createdAt.epochMilliseconds < oldest.epochMilliseconds) return null;
  return draft as Extract<CategoryTaxDraft, { kind: K }>;
}

/**
 * Spends the two-step code given for this stored draft, in the open unit, and removes the draft.
 * The subject comes from the stored row, never from the request.
 */
export async function spendTaxDraft(
  deps: Pick<CategoryTaxWriteDependencies, 'taxRules' | 'stepUp'>,
  context: CallContext,
  draft: CategoryTaxDraft,
): Promise<Result<ConsumedStepUp, TaxStepUpFailure>> {
  await deps.taxRules.deleteDraft(context.market, draft.id);
  return spendTaxCode(deps, context, CATALOG_CATEGORY_TAX_STEP_UP, taxDraftSubject(draft));
}

/** Spends a two-step code of this admin given for exactly this subject, in the open unit. */
export async function spendTaxCode(
  deps: { readonly stepUp: StepUpProofConsumer },
  context: CallContext,
  actionKey: string,
  subject: string,
): Promise<Result<ConsumedStepUp, TaxStepUpFailure>> {
  const spent = await deps.stepUp.consume(context, actionKey, subject);
  if (spent.ok) return ok(spent.value);
  const { error } = spent;
  if (
    error.code === 'second-factor.required' ||
    error.code === 'second-factor.enrolment-required'
  ) {
    return err({ code: error.code, actionKey: error.actionKey });
  }
  return err({ code: error.code === 'access.unavailable' ? error.code : 'access.denied' });
}

/** A live category of the tree, or the refusal. */
export function liveCategory(
  nodes: readonly EditableCategory[],
  id: Id<'Category'>,
): Result<EditableCategory, { readonly code: 'category.not-found' | 'category.not-editable' }> {
  const found = nodes.find((node) => node.id === id);
  if (found === undefined) return err({ code: 'category.not-found' });
  return isEditable(found.status) ? ok(found) : err({ code: 'category.not-editable' });
}
