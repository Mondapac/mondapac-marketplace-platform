import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BUSINESS_ACTIVITY_READ } from '../../contracts/permissions';
import { ACTIVITY_CATEGORIES_MAX } from '../../domain/business-activity';
import {
  activityTreeOf,
  levelCountsOf,
  scopeOf,
  type LevelCounts,
} from '../business-activities/activity-reach';
import {
  activityIdOf,
  adminAccountOf,
  closedInput,
  invalid,
  invalidFields,
  type ValidationFailure,
} from '../business-activities/business-activity-views';
import type { BusinessActivityReader } from '../ports/business-activity.reader';
import type { BusinessActivityRepository } from '../ports/business-activity.repository';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { CategoryTreeReader } from '../ports/category-tree.reader';
import type { SellerActivityReader } from '../ports/seller-activity.reader';

export interface BusinessActivityReachInput {
  /** The branches to preview: an array of ids, or one comma-separated string (a query). */
  readonly categoryIds?: unknown;
  /** The saved activity the preview is compared with (what removing branches would take). */
  readonly activityId?: unknown;
}

export interface ActivityReachView extends LevelCounts {
  /** Published products inside the scope (a product counts once). */
  readonly publishedProducts: number;
  /** Of them, platform products: what a seller of the activity can sell from the catalogue. */
  readonly platformProducts: number;
}

/** What the change takes away from the saved activity; counts are null when unreadable. */
export interface ActivityRemovalView {
  /** Live categories in the saved scope that the new scope no longer reaches. */
  readonly categories: number;
  /** Published products that leave the reach (none of their categories stays inside). */
  readonly publishedProducts: number;
  /** Sellers carrying the activity, who lose these categories unless another activity has them. */
  readonly sellerCount: number | null;
  readonly mainSellerCount: number | null;
}

export interface BusinessActivityReachOutput {
  readonly reach: ActivityReachView;
  /** Null without `activityId`, or when nothing of the saved scope is lost. */
  readonly removed: ActivityRemovalView | null;
}

export type BusinessActivityReachFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'business-activity.not-found' }
  | ValidationFailure;

export interface BusinessActivityReachDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly activities: Pick<BusinessActivityRepository, 'findById'>;
  readonly activityReader: Pick<BusinessActivityReader, 'publishedProductReach'>;
  readonly treeReader: Pick<CategoryTreeReader, 'nodes'>;
  readonly policy: Pick<CatalogMarketPolicy, 'locales'>;
  readonly sellerActivities: Pick<SellerActivityReader, 'usageOf'>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * `business-activity.reach` (business activities v2, phase 2): the live preview of the activity
 * page. For a set of linked branches (saved or not) it counts what a seller of the activity would
 * reach: departments, categories, product categories, published products and platform products.
 * With `activityId` it also counts what the change takes from the saved activity: categories,
 * published products leaving the reach, and the sellers carrying the activity. It reads and writes
 * nothing else; a branch that is not live adds nothing (the save checks levels). Rule
 * `catalog.business-activity.read`, admin population.
 */
export class BusinessActivityReach extends UseCase<
  BusinessActivityReachInput,
  BusinessActivityReachOutput,
  BusinessActivityReachFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.business-activity-reach',
    rule: { kind: 'permissions', allOf: [CATALOG_BUSINESS_ACTIVITY_READ.key] },
  };

  readonly #logger = new Logger('BusinessActivityReach');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BusinessActivityReachDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BusinessActivityReachInput,
  ): Promise<Result<BusinessActivityReachOutput, BusinessActivityReachFailure>> {
    const result = await this.#reach(context, input);
    this.#logger.log({
      msg: 'catalog.business-activity-reach',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #reach(
    context: CallContext,
    input: BusinessActivityReachInput,
  ): Promise<Result<BusinessActivityReachOutput, BusinessActivityReachFailure>> {
    if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['categoryIds', 'activityId']);
    if (!body.ok) return body;
    const ids = categoryIdsOf(body.value['categoryIds']);
    if (!ids.ok) return ids;
    let activityId: Id<'BusinessActivity'> | null = null;
    const rawActivity = body.value['activityId'];
    if (rawActivity !== undefined && rawActivity !== null && rawActivity !== '') {
      const parsed = activityIdOf(rawActivity, 'activityId');
      if (!parsed.ok) return err({ code: 'business-activity.not-found' });
      activityId = parsed.value;
    }
    const { market } = context;

    const read = await this.deps.unitOfWork.run<
      {
        readonly reach: ActivityReachView;
        readonly removed: Omit<ActivityRemovalView, 'sellerCount' | 'mainSellerCount'> | null;
      } | null,
      BusinessActivityReachFailure
    >(
      market,
      async () => {
        let saved: readonly Id<'Category'>[] | null = null;
        if (activityId !== null) {
          const found = await this.deps.activities.findById(market, activityId);
          if (found === null) return err({ code: 'business-activity.not-found' } as const);
          saved = found.categoryIds;
        }
        const tree = await activityTreeOf(market, this.deps);
        if (tree === null) return ok(null);
        const scope = scopeOf(tree, ids.value);
        const products = await this.deps.activityReader.publishedProductReach(market, [...scope]);
        const reach: ActivityReachView = {
          ...levelCountsOf(tree, scope),
          publishedProducts: products.all,
          platformProducts: products.platform,
        };
        if (saved === null) return ok({ reach, removed: null });
        const before = scopeOf(tree, saved);
        const lost = new Set([...before].filter((id) => !scope.has(id)));
        if (lost.size === 0) return ok({ reach, removed: null });
        const leaving = await this.deps.activityReader.publishedProductReach(
          market,
          [...lost],
          [...scope],
        );
        const liveLost = tree.live.filter((category) => lost.has(category.id)).length;
        return ok({ reach, removed: { categories: liveLost, publishedProducts: leaving.all } });
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    if (read.value === null) return err({ code: 'access.unavailable' });
    const { reach, removed } = read.value;
    if (removed === null || activityId === null) return ok({ reach, removed: null });
    // The sellers module opens its own units, so it is asked after this one closed.
    const usage = await this.deps.sellerActivities.usageOf(context, [activityId]);
    const counts = usage.ok ? (usage.value.get(activityId) ?? null) : null;
    return ok({
      reach,
      removed: {
        ...removed,
        sellerCount: usage.ok ? (counts?.sellerCount ?? 0) : null,
        mainSellerCount: usage.ok ? (counts?.mainSellerCount ?? 0) : null,
      },
    });
  }
}

/** Reads the branch ids: an array, or a comma-separated string; at most 100, no repeats. */
function categoryIdsOf(raw: unknown): Result<Id<'Category'>[], ValidationFailure> {
  if (raw === undefined || raw === null || raw === '') return ok([]);
  const list: unknown[] =
    typeof raw === 'string' ? raw.split(',') : Array.isArray(raw) ? raw : [Symbol('type')];
  if (list.length > ACTIVITY_CATEGORIES_MAX) return invalid('categoryIds', 'too-many');
  const fields: { path: string; code: string }[] = [];
  const seen = new Set<string>();
  const ids: Id<'Category'>[] = [];
  list.forEach((entry, index) => {
    const parsed =
      typeof entry === 'string' && UUID.test(entry) ? parseId<'Category'>(entry) : null;
    if (parsed === null || !parsed.ok) {
      fields.push({ path: `categoryIds.${index}`, code: 'format' });
    } else if (!seen.has(parsed.value)) {
      seen.add(parsed.value);
      ids.push(parsed.value);
    }
  });
  return fields.length > 0 ? invalidFields(fields) : ok(ids);
}
