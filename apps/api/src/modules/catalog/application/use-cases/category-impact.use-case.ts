import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { categoryImpact, type CategoryImpactCounts } from '../../domain/category-admin-tree';
import { CategoryTreeUnavailableError, MAX_TREE_NODES } from '../../domain/category-tree';
import { CATALOG_CATEGORY_TREE_VIEW } from '../../contracts/permissions';
import {
  CATEGORY_COUNT_BUDGET_MS,
  categoryIdOf,
  closedInput,
  invalid,
  type CategoryActionProbes,
  type ValidationFailure,
} from '../categories/category-admin-views';
import {
  featureSetChanges,
  planArchive,
  planMerge,
  planMove,
} from '../../domain/category-restructure';
import {
  clearRestructure,
  type CategoryRestructureFailure,
  type RestructureCheckDependencies,
  type RestructureSpec,
} from '../categories/category-restructure';
import {
  readTaxTree,
  taxEffectView,
  type CategoryTaxDependencies,
  type TaxEffectView,
} from '../categories/category-tax-rules';
import { restructureTaxChanges } from '../../domain/category-tax-rule';
import type { AdminCategoryReader } from '../ports/admin-category.reader';
import type { CategoryAttributeLinkStore } from '../ports/category-attribute-link.store';

export const CATEGORY_IMPACT_ACTIONS = ['move', 'merge', 'archive'] as const;
export type CategoryImpactAction = (typeof CATEGORY_IMPACT_ACTIONS)[number];

export interface CategoryImpactInput {
  readonly categoryId: unknown;
  readonly action?: unknown;
  /** Move: the new parent (null: a department); merge: the target. Adds `featureSetChanges`. */
  readonly targetId?: unknown;
}

export interface CategoryImpactOutput extends CategoryImpactCounts {
  readonly action: CategoryImpactAction;
  /** False when the time bound ran out: every count is then "at least". */
  readonly complete: boolean;
  /**
   * With a target (move or merge): the products whose feature set would change (review
   * amendments, C4). "At least" too when `complete` is false.
   */
  readonly featureSetChanges?: number;
  /**
   * For a move with a target: the live categories that would inherit another tax rule and the
   * published products there that would then differ from it (ADR-0073 decision 8). With any, the
   * move needs a tax draft and a two-step code. Absent when the tree refuses the move.
   */
  readonly tax?: TaxEffectView;
  /**
   * What would refuse the change now, as the change itself checks it before writing (category
   * editor design section 6): the plan on the tree (subcategories, depth, sibling names, products
   * on an upper level, the only category of a product, too many products) and the certificate rules
   * that name a category it retires. Given for an archive and for a move or merge with a target,
   * to a holder of `catalog.category-tree.restructure`; empty when nothing refuses it. Not bound by
   * the 10 seconds of the counts: it is the change's own check. Advisory: the change checks again.
   */
  readonly blockers?: readonly ImpactBlocker[];
}

/** One reason a change would be refused: the refusal code of the change and its numbers. */
export interface ImpactBlocker {
  readonly code: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export type CategoryImpactFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'category.not-found' }
  | { readonly code: 'catalog.categories-unavailable' }
  | ValidationFailure;

export interface CategoryImpactDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly adminCategoryReader: AdminCategoryReader;
  readonly linkStore: Pick<CategoryAttributeLinkStore, 'all'>;
  /** The reads and the certificate check a change runs before its unit (it writes nothing). */
  readonly store: RestructureCheckDependencies['store'];
  readonly restructure: RestructureCheckDependencies['restructure'];
  readonly policy: RestructureCheckDependencies['policy'];
  readonly retirement: RestructureCheckDependencies['retirement'];
  readonly taxRules: CategoryTaxDependencies['taxRules'];
  /**
   * Whether the caller holds `catalog.category-tree.restructure`: only who may run the change is
   * told what blocks it (the certificate type codes of a rule are not for a viewer).
   */
  readonly categoryProbes: Pick<CategoryActionProbes, 'restructure'>;
}

/** The refusals a blocker never reports: they are about the request, not the change. */
const NOT_BLOCKERS = new Set(['category.not-found', 'validation.failed', 'access.denied']);

/** A refusal of the plan or of the certificate check as a blocker: its code and its numbers. */
function blockerOf(failure: CategoryRestructureFailure): ImpactBlocker {
  // The tree or the certificate check could not be read: the change would fail closed too.
  if (failure.code === 'access.unavailable') return { code: 'category.check-unavailable' };
  const { code, ...details } = failure as { code: string } & Record<string, unknown>;
  return Object.keys(details).length === 0 ? { code } : { code, details };
}

/**
 * `platform-category.impact` (catalog design 9.2a; categories package C1): what a move, a merge or
 * an archive of a category would touch: published products in its subtree, their Offers, the listed
 * Offers and those with an active certification tag. Advisory: a change sends nothing from it and
 * re-checks its own guards. Bounded at 10 seconds, then `complete` is false. Rule: the key
 * `catalog.category-tree.view` (the design's `catalog.product.view` is replaced by the new view
 * key, plan section 11) and the admin population.
 */
export class CategoryImpact extends UseCase<
  CategoryImpactInput,
  CategoryImpactOutput,
  CategoryImpactFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.category-impact',
    rule: { kind: 'permissions', allOf: [CATALOG_CATEGORY_TREE_VIEW.key] },
  };

  readonly #logger = new Logger('CategoryImpact');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryImpactDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CategoryImpactInput,
  ): Promise<Result<CategoryImpactOutput, CategoryImpactFailure>> {
    const result = await this.#read(context, input);
    this.#logger.log({
      msg: 'catalog.category-impact',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #read(
    context: CallContext,
    input: CategoryImpactInput,
  ): Promise<Result<CategoryImpactOutput, CategoryImpactFailure>> {
    if (context.actor.kind !== 'authenticated' || context.actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const body = closedInput(input, ['categoryId', 'action', 'targetId']);
    if (!body.ok) return body;
    const id = categoryIdOf(body.value['categoryId']);
    if (!id.ok) return id;
    const rawAction = body.value['action'];
    if (
      typeof rawAction !== 'string' ||
      !(CATEGORY_IMPACT_ACTIONS as readonly string[]).includes(rawAction)
    ) {
      return invalid('action', rawAction === undefined ? 'required' : 'unknown');
    }
    const action = rawAction as CategoryImpactAction;
    const rawTarget = body.value['targetId'];
    let target: { readonly id: string | null } | null = null;
    if (rawTarget !== undefined) {
      if (action === 'archive') return invalid('targetId', 'unknown');
      if (rawTarget === null && action === 'move') {
        target = { id: null };
      } else {
        const parsed = categoryIdOf(rawTarget);
        if (!parsed.ok) return invalid('targetId', 'format');
        target = { id: parsed.value };
      }
    }
    const { market } = context;
    const { adminCategoryReader } = this.deps;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        const nodes = await adminCategoryReader.categories(market, MAX_TREE_NODES + 1);
        if (!nodes.some((node) => node.id === id.value)) return ok(null);
        const counted = await adminCategoryReader.productFacts(market, CATEGORY_COUNT_BUDGET_MS);
        const links =
          target === null ? null : await this.deps.linkStore.all(market, MAX_TREE_NODES + 1);
        return ok({ nodes, counted, links });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    if (read.value === null) return err({ code: 'category.not-found' });
    let answer: CategoryImpactOutput;
    try {
      const { nodes, counted, links } = read.value;
      const counts = categoryImpact(nodes, id.value, counted.facts);
      if (target === null || links === null || action === 'archive') {
        answer = { ...counts, action, complete: counted.complete };
      } else {
        if (target.id !== null && !nodes.some((node) => node.id === target.id)) {
          return err({ code: 'category.not-found' });
        }
        const families = new Map(links.map((link) => [link.categoryId as string, link.familyId]));
        const changes = featureSetChanges(
          nodes,
          id.value,
          action,
          target.id,
          (categoryId) => families.get(categoryId),
          counted.facts,
        );
        answer = { ...counts, action, complete: counted.complete, featureSetChanges: changes };
      }
    } catch (error) {
      if (error instanceof CategoryTreeUnavailableError) {
        return err({ code: 'catalog.categories-unavailable' });
      }
      throw error;
    }
    if (action !== 'archive' && target === null) return ok(answer);
    if (action === 'move' && target !== null) {
      const tax = await this.#moveTax(context, id.value, target.id as Id<'Category'> | null);
      if (!tax.ok) return tax;
      if (tax.value !== null) answer = { ...answer, tax: tax.value };
    }
    // A viewer sees the counts; the blockers are for who may make the change.
    const mayRestructure = await this.deps.categoryProbes.restructure.execute(context, {});
    if (!mayRestructure.ok) return ok(answer);
    // The checks the change runs before its unit, with no unit open (the certificate check opens
    // its own): the first refusal is the blocker, as the change would answer it.
    const blockers = await this.#blockers(context, id.value, action, target?.id ?? null);
    return ok({ ...answer, blockers });
  }

  /** What a move changes of inherited tax; null when the tree refuses the move. */
  #moveTax(
    context: CallContext,
    categoryId: Id<'Category'>,
    parentId: Id<'Category'> | null,
  ): Promise<Result<TaxEffectView | null, CategoryImpactFailure>> {
    const { market } = context;
    const { deps } = this;
    return deps.unitOfWork.run<TaxEffectView | null, CategoryImpactFailure>(
      market,
      async () => {
        const tree = await readTaxTree(deps, market);
        if (tree === null) return err({ code: 'access.unavailable' } as const);
        const node = tree.nodes.find((entry) => entry.id === categoryId);
        if (node === undefined) return ok(null);
        const maxDepth = deps.policy.maxCategoryDepth(market);
        // The products' level is the move's own check; it does not change the tax.
        const plan = planMove(tree.nodes, node, parentId, maxDepth, new Map());
        if (!plan.ok) return ok(null);
        const offered = deps.policy.taxCategoryCodes(market);
        const changes = restructureTaxChanges(tree.nodes, tree.rules, offered, plan.value);
        return ok(await taxEffectView(deps, market, tree.nodes, changes));
      },
      { readOnly: true },
    );
  }

  async #blockers(
    context: CallContext,
    categoryId: Id<'Category'>,
    action: CategoryImpactAction,
    targetId: string | null,
  ): Promise<readonly ImpactBlocker[]> {
    const maxDepth = this.deps.policy.maxCategoryDepth(context.market);
    const target = targetId as Id<'Category'> | null;
    const plan: RestructureSpec['plan'] =
      action === 'archive'
        ? (nodes, node, read) => planArchive(nodes, node, read.archiveProducts)
        : action === 'move'
          ? (nodes, node, read) => planMove(nodes, node, target, maxDepth, read.directProducts)
          : (nodes, node, read) =>
              planMerge(nodes, node, target as Id<'Category'>, maxDepth, read.directProducts);
    const cleared = await clearRestructure(this.deps, context, {
      targetId: categoryId,
      kind: action,
      plan,
    });
    if (cleared.ok || NOT_BLOCKERS.has(cleared.error.code)) return [];
    return [blockerOf(cleared.error)];
  }
}
