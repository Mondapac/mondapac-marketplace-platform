import { err, ok } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import { isEditable, type EditableCategory } from './category-edit';
import { mergedInto, type RestructurePlan } from './category-restructure';

/**
 * The tax rule of a category (ADR-0073 decision 8; tax section PR 1.3): the tax category a new
 * product in it starts with, or "the seller must choose". The nearest category with a rule wins,
 * itself first, as for allergen presets; no rule on the way up means the seller must choose. The
 * rule is a starting value only: a changed rule or a moved category never changes a product. This
 * file is the pure part; it knows tax category codes of the Market, never a rate.
 */

/**
 * What a category says for itself. `parent`: it had a rule and follows its parent again; the row
 * stays, so its version only goes up. A category that never had a rule has no row at all.
 */
export const TAX_RULE_CHOICES = ['tax-category', 'seller-chooses', 'parent'] as const;
export type TaxRuleChoice = (typeof TAX_RULE_CHOICES)[number];

/** A choice as the admin makes it; the code is there exactly with `tax-category`. */
export interface TaxRuleValue {
  readonly choice: TaxRuleChoice;
  readonly taxCategoryCode: string | null;
}

/** The stored rule of one category. */
export interface CategoryTaxRule extends TaxRuleValue {
  readonly categoryId: Id<'Category'>;
  readonly version: number;
}

export type TaxRuleRefusal = {
  readonly code: 'validation.failed';
  readonly fields: readonly { path: string; code: string }[];
};

const FOLLOWS_PARENT: TaxRuleValue = { choice: 'parent', taxCategoryCode: null };

/** A request's choice as a rule: the code must be one the Market lists. */
export function taxRuleValueOf(
  choice: unknown,
  taxCategoryCode: unknown,
  offered: readonly string[],
): Result<TaxRuleValue, TaxRuleRefusal> {
  const refuse = (path: string, code: string) =>
    err({ code: 'validation.failed', fields: [{ path, code }] } as const);
  if (typeof choice !== 'string' || !(TAX_RULE_CHOICES as readonly string[]).includes(choice)) {
    return refuse('choice', choice === undefined ? 'required' : 'value');
  }
  const code = taxCategoryCode ?? null;
  if (choice !== 'tax-category') {
    if (code !== null) return refuse('taxCategoryCode', 'not-expected');
    return ok({ choice: choice as TaxRuleChoice, taxCategoryCode: null });
  }
  if (code === null) return refuse('taxCategoryCode', 'required');
  if (typeof code !== 'string' || !offered.includes(code)) {
    return refuse('taxCategoryCode', 'value');
  }
  return ok({ choice, taxCategoryCode: code });
}

export const sameTaxRule = (a: TaxRuleValue, b: TaxRuleValue): boolean =>
  a.choice === b.choice && a.taxCategoryCode === b.taxCategoryCode;

/** What a category without a row says: it follows its parent. */
export const taxRuleOrParent = (rule: TaxRuleValue | undefined): TaxRuleValue =>
  rule ?? FOLLOWS_PARENT;

/** The value a new product starts with, and where it comes from. */
export interface EffectiveTaxRule {
  /** The tax category code, or null: the seller must choose. */
  readonly taxCategoryCode: string | null;
  /** The category that holds the rule; null when none on the way up does ("not set"). */
  readonly sourceCategoryId: Id<'Category'> | null;
}

/** The fields of a category the rule reads. */
export type TaxTreeNode = Pick<EditableCategory, 'id' | 'parentId' | 'status' | 'mergedIntoId'>;

export type TaxRules = ReadonlyMap<string, TaxRuleValue>;

/**
 * The rule in force at the head of `chain` (a category, then its parent, up to the root). A code
 * the Market no longer lists counts as "the seller must choose": it is never skipped for a rule
 * higher up, which would silently start products with another tax.
 */
export function effectiveTaxRule(
  chain: readonly Id<'Category'>[],
  rules: TaxRules,
  offered: readonly string[],
): EffectiveTaxRule {
  for (const id of chain) {
    const rule = rules.get(id);
    if (rule === undefined || rule.choice === 'parent') continue;
    const code = rule.taxCategoryCode;
    return {
      taxCategoryCode: code !== null && offered.includes(code) ? code : null,
      sourceCategoryId: id,
    };
  }
  return { taxCategoryCode: null, sourceCategoryId: null };
}

type ParentOf = (id: string) => Id<'Category'> | null;

/** A category and its ancestors, nearest first. */
export function taxChainOf(parentOf: ParentOf, id: Id<'Category'>): Id<'Category'>[] {
  const chain: Id<'Category'>[] = [];
  let at: Id<'Category'> | null = id;
  while (at !== null) {
    chain.push(at);
    if (chain.length > 64) throw new Error('category tree: loop');
    at = parentOf(at);
  }
  return chain;
}

/** The live categories where neither they nor a category above them hold a rule ("not set"). */
export function categoriesWithoutTaxRule(
  nodes: readonly TaxTreeNode[],
  rules: TaxRules,
): Id<'Category'>[] {
  const parents = new Map(nodes.map((node) => [node.id as string, node.parentId]));
  const parentOf: ParentOf = (id) => parents.get(id) ?? null;
  return nodes
    .filter(
      ({ id, status }) =>
        isEditable(status) &&
        effectiveTaxRule(taxChainOf(parentOf, id), rules, []).sourceCategoryId === null,
    )
    .map(({ id }) => id);
}

/** One live category whose new products would start with another value. */
export interface InheritedTaxChange {
  readonly categoryId: Id<'Category'>;
  readonly from: string | null;
  readonly to: string | null;
}

/** A category a change retires, with the one its products resolve to; null when archived. */
type RetiredInto = ReadonlyMap<string, Id<'Category'> | null>;

/**
 * The live categories whose value in force differs between two states of the tree or its rules.
 * "Not set" and "the seller must choose" are the same to a product, so a change between them is
 * no change. `after.retired` holds the categories the change retires: a merged one stands for the
 * category it is merged into, whose value its products start with afterwards; an archived one
 * (null) is left out.
 */
function changesBetween(
  nodes: readonly TaxTreeNode[],
  offered: readonly string[],
  before: { readonly parentOf: ParentOf; readonly rules: TaxRules },
  after: { readonly parentOf: ParentOf; readonly rules: TaxRules; readonly retired: RetiredInto },
): InheritedTaxChange[] {
  const value = (state: { parentOf: ParentOf; rules: TaxRules }, id: Id<'Category'>) =>
    effectiveTaxRule(taxChainOf(state.parentOf, id), state.rules, offered).taxCategoryCode;
  const found: InheritedTaxChange[] = [];
  for (const node of nodes) {
    const standsIn = after.retired.get(node.id);
    if (!isEditable(node.status) || standsIn === null) continue;
    const from = value(before, node.id);
    const to = value(after, standsIn ?? node.id);
    if (from !== to) found.push({ categoryId: node.id, from, to });
  }
  return found;
}

const parentsOf = (nodes: readonly TaxTreeNode[]) =>
  new Map<string, Id<'Category'> | null>(nodes.map((node) => [node.id, node.parentId]));

/** What a new rule on `categoryId` changes: the category and the live ones that follow it. */
export function taxRuleChanges(
  nodes: readonly TaxTreeNode[],
  rules: TaxRules,
  offered: readonly string[],
  categoryId: Id<'Category'>,
  value: TaxRuleValue,
): InheritedTaxChange[] {
  const parents = parentsOf(nodes);
  const parentOf: ParentOf = (id) => parents.get(id) ?? null;
  return changesBetween(
    nodes,
    offered,
    { parentOf, rules },
    { parentOf, rules: new Map(rules).set(categoryId, value), retired: new Map() },
  );
}

/** What a planned move or merge changes: the live categories whose products start with another value. */
export function restructureTaxChanges(
  nodes: readonly TaxTreeNode[],
  rules: TaxRules,
  offered: readonly string[],
  plan: Pick<RestructurePlan, 'changes'>,
): InheritedTaxChange[] {
  const before = parentsOf(nodes);
  const after = new Map(before);
  const retired = new Map<string, Id<'Category'> | null>();
  for (const change of plan.changes) {
    if (change.parentId !== undefined) after.set(change.id, change.parentId);
    if (change.kind !== 'moved') retired.set(change.id, change.mergedIntoId ?? null);
  }
  return changesBetween(
    nodes,
    offered,
    { parentOf: (id) => before.get(id) ?? null, rules },
    { parentOf: (id) => after.get(id) ?? null, rules, retired },
  );
}

/**
 * The categories whose products start with the value of `categoryId`: itself, the live ones below
 * it that follow it (a category with its own rule cuts its branch off), and the rows merged into
 * any of those, whose products resolve there.
 */
export function taxRuleScope(
  nodes: readonly EditableCategory[],
  rules: TaxRules,
  categoryId: Id<'Category'>,
): { readonly live: readonly Id<'Category'>[]; readonly withMerged: readonly Id<'Category'>[] } {
  const children = new Map<string, Id<'Category'>[]>();
  for (const node of nodes) {
    if (node.parentId === null || !isEditable(node.status)) continue;
    const list = children.get(node.parentId);
    if (list === undefined) children.set(node.parentId, [node.id]);
    else list.push(node.id);
  }
  const live = [categoryId];
  for (const at of live) {
    for (const child of children.get(at) ?? []) {
      if (taxRuleOrParent(rules.get(child)).choice === 'parent') live.push(child);
    }
  }
  return { live, withMerged: [...live, ...mergedInto(nodes, live)] };
}

/** How long a stored draft may be confirmed. */
export const TAX_DRAFT_MINUTES = 30;

/** A two-step code belongs to one draft on one state of the tree (ADR-0073 decision 10.1). */
export const taxDraftSubject = (draft: {
  readonly id: Id<'CategoryTaxDraft'>;
  readonly treeVersion: number;
}): string => `${draft.id}:${draft.treeVersion}`;

/** The tax category a new product in a category starts with; null: the seller must choose. */
export type TaxDefaultOf = (categoryId: string) => string | null;

/**
 * The starting value of every category of the Market, from one read of the tree and its rules (tax
 * section PR 1.4). A merged category answers for the one its products resolve to; an unknown id has
 * no value.
 */
export function taxDefaultsOf(
  nodes: readonly TaxTreeNode[],
  rules: TaxRules,
  offered: readonly string[],
): TaxDefaultOf {
  const byId = new Map<string, TaxTreeNode>(nodes.map((node) => [node.id, node]));
  const parentOf: ParentOf = (id) => byId.get(id)?.parentId ?? null;
  return (categoryId) => {
    let node = byId.get(categoryId);
    for (let hops = 0; node?.mergedIntoId != null; hops += 1) {
      if (hops > 64) throw new Error('category tree: merge loop');
      node = byId.get(node.mergedIntoId);
    }
    if (node === undefined) return null;
    return effectiveTaxRule(taxChainOf(parentOf, node.id), rules, offered).taxCategoryCode;
  };
}
