import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BUSINESS_ACTIVITY_READ } from '../../contracts/permissions';
import { ACTIVITY_CATEGORY_MAX_DEPTH } from '../../domain/business-activity';
import { activityTreeOf, scopeOf } from '../business-activities/activity-reach';
import { adminAccountOf, closedInput } from '../business-activities/business-activity-views';
import type { BusinessActivityReader } from '../ports/business-activity.reader';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { CategoryTreeReader } from '../ports/category-tree.reader';

/** One branch an activity may link (a live category on level 1 or 2), with what it reaches. */
export interface ActivityBranchView {
  readonly id: string;
  /** Null for a department (level 1). */
  readonly parentId: string | null;
  /** 0 for a department, 1 for a category under it. */
  readonly depth: number;
  /** In the Market's default locale. */
  readonly name: string;
  /** Live categories below it, at any depth. */
  readonly categoryCount: number;
  /** Published products at or below it (a product counts once). */
  readonly publishedProducts: number;
}

export interface BusinessActivityCategoryTreeOutput {
  /** Depth first, siblings in the tree's order. */
  readonly branches: readonly ActivityBranchView[];
  /** The Market's locales: the activity page's name rows offer the supported ones. */
  readonly locales: { readonly default: string; readonly supported: readonly string[] };
}

export type BusinessActivityCategoryTreeFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    };

export interface BusinessActivityCategoryTreeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly activityReader: Pick<BusinessActivityReader, 'publishedProductReach'>;
  readonly treeReader: Pick<CategoryTreeReader, 'nodes'>;
  readonly policy: Pick<CatalogMarketPolicy, 'locales'>;
}

/** More branches than this and the counts are not read (the page would be unusable anyway). */
export const ACTIVITY_BRANCHES_MAX = 400;

/**
 * `business-activity.category-tree` (business activities v2, phase 2): the branches an activity
 * may link, for the tree on the activity page: live categories on level 1 and 2 with how many
 * categories lie below each and how many published products it reaches (the same scope helper as
 * the seller's picker), and the Market's locales for the page's name rows. Rule `catalog.business-activity.read`, admin population. A tree that
 * cannot be built, or more than {@link ACTIVITY_BRANCHES_MAX} branches, is `access.unavailable`.
 */
export class BusinessActivityCategoryTree extends UseCase<
  Record<string, unknown>,
  BusinessActivityCategoryTreeOutput,
  BusinessActivityCategoryTreeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.business-activity-category-tree',
    rule: { kind: 'permissions', allOf: [CATALOG_BUSINESS_ACTIVITY_READ.key] },
  };

  readonly #logger = new Logger('BusinessActivityCategoryTree');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BusinessActivityCategoryTreeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<BusinessActivityCategoryTreeOutput, BusinessActivityCategoryTreeFailure>> {
    const result = await this.#tree(context, input);
    this.#logger.log({
      msg: 'catalog.business-activity-category-tree',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #tree(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<BusinessActivityCategoryTreeOutput, BusinessActivityCategoryTreeFailure>> {
    if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
    const body = closedInput(input, []);
    if (!body.ok) return body;
    const { market } = context;
    const read = await this.deps.unitOfWork.run<readonly ActivityBranchView[] | null, never>(
      market,
      async () => {
        const tree = await activityTreeOf(market, this.deps);
        if (tree === null) return ok(null);
        const pickable = tree.live.filter(
          (category) => category.depth <= ACTIVITY_CATEGORY_MAX_DEPTH,
        );
        if (pickable.length > ACTIVITY_BRANCHES_MAX) return ok(null);
        const liveIds = new Set<Id<'Category'>>(tree.live.map((category) => category.id));
        const branches: ActivityBranchView[] = [];
        for (const category of pickable) {
          const scope = scopeOf(tree, [category.id]);
          let below = 0;
          for (const id of scope) if (id !== category.id && liveIds.has(id)) below += 1;
          const products = await this.deps.activityReader.publishedProductReach(market, [...scope]);
          branches.push({
            id: category.id,
            parentId: category.parentId,
            depth: category.depth,
            name: category.name,
            categoryCount: below,
            publishedProducts: products.all,
          });
        }
        return ok(branches);
      },
      { readOnly: true },
    );
    if (!read.ok || read.value === null) return err({ code: 'access.unavailable' });
    const locales = this.deps.policy.locales(market);
    return ok({
      branches: read.value,
      locales: { default: locales.default, supported: [...locales.supported] },
    });
  }
}
