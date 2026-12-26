import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  CATALOG_CATEGORY_TAX_MANAGE,
  CATALOG_CATEGORY_TREE_RESTRUCTURE,
} from '../../contracts/permissions';
import { planMove, type RestructureRefusal } from '../../domain/category-restructure';
import { restructureTaxChanges } from '../../domain/category-tax-rule';
import {
  categoryIdOf,
  closedInput,
  editorAccountOf,
  invalid,
  versionOf,
} from '../categories/category-editor';
import {
  liveCategory,
  readTaxTree,
  storeTaxDraft,
  type CategoryTaxDraftDependencies,
  type CategoryTaxFailure,
  type TaxDraftView,
  secondAdminMissing,
} from '../categories/category-tax-rules';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';

export type CategoryMoveTaxDraftFailure =
  | CategoryTaxFailure
  | RestructureRefusal
  /** The move changes no inherited tax: it needs no draft and no code. */
  | { readonly code: 'category.tax-draft-not-needed' };

/**
 * `platform-category.draft-move-tax` (tax section PR 1.3; ADR-0073 decision 10.1): before a move that
 * changes the tax rule live categories inherit, stores the move (category, new parent, tree
 * version) as a draft and answers its effect. The two-step code is given for the draft and
 * `platform-category.move` spends it. Nothing moves here. Only the shape of the move is checked
 * (cycle, depth, names); the move checks everything. Rule: the protected keys
 * `catalog.category-tree.restructure` and `catalog.category-tax.manage`; refused in an acting-as
 * session.
 */
export class CategoryMoveTaxDraft extends UseCase<
  Record<string, unknown>,
  TaxDraftView,
  CategoryMoveTaxDraftFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.category-move-tax-draft',
    rule: {
      kind: 'permissions',
      allOf: [CATALOG_CATEGORY_TREE_RESTRUCTURE.key, CATALOG_CATEGORY_TAX_MANAGE.key],
    },
  };

  readonly #logger = new Logger('CategoryMoveTaxDraft');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryTaxDraftDependencies & {
      readonly policy: Pick<
        CatalogMarketPolicy,
        'taxCategories' | 'taxCategoryCodes' | 'maxCategoryDepth'
      >;
    },
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<TaxDraftView, CategoryMoveTaxDraftFailure>> {
    const accountId = editorAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['categoryId', 'treeVersion', 'parentId']);
    if (!body.ok) return body;
    const id = categoryIdOf(body.value['categoryId']);
    if (!id.ok) return id;
    const treeVersion = versionOf(body.value['treeVersion'], 'treeVersion');
    if (!treeVersion.ok) return treeVersion;
    const rawParent = body.value['parentId'];
    if (rawParent === undefined) return invalid('parentId', 'required');
    let parentId: Id<'Category'> | null = null;
    if (rawParent !== null) {
      const parsed = categoryIdOf(rawParent);
      if (!parsed.ok) return err({ code: 'category.parent-not-found' });
      parentId = parsed.value;
    }
    const { market } = context;
    const { deps } = this;
    if (await secondAdminMissing(deps, context, accountId)) {
      return err({ code: 'tax.second-admin-no-step' });
    }
    try {
      return await deps.unitOfWork.run<TaxDraftView, CategoryMoveTaxDraftFailure>(
        market,
        async () => {
          const stored = await deps.categories.treeVersion(market);
          if (stored.version !== treeVersion.value) return err({ code: 'conflict.stale' } as const);
          const tree = await readTaxTree(deps, market);
          if (tree === null) return err({ code: 'access.unavailable' } as const);
          const category = liveCategory(tree.nodes, id.value);
          if (!category.ok) return category;
          const maxDepth = deps.policy.maxCategoryDepth(market);
          const plan = planMove(tree.nodes, category.value, parentId, maxDepth, new Map());
          if (!plan.ok) return plan;
          const changes = restructureTaxChanges(
            tree.nodes,
            tree.rules,
            deps.policy.taxCategoryCodes(market),
            plan.value,
          );
          if (changes.length === 0) return err({ code: 'category.tax-draft-not-needed' } as const);
          return ok(
            await storeTaxDraft(
              deps,
              market,
              {
                id: deps.ids.next<'CategoryTaxDraft'>(),
                kind: 'move',
                categoryId: id.value,
                parentId,
                treeVersion: stored.version,
                accountId,
                createdAt: deps.clock.now(),
              },
              tree.nodes,
              changes,
            ),
          );
        },
      );
    } catch (error) {
      this.#logger.error({
        msg: 'catalog.category-move-tax-draft-failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
  }
}
