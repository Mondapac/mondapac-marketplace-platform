import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_OWN_PRODUCT_EDIT } from '../../contracts/permissions';
import type { BusinessActivityReader } from '../ports/business-activity.reader';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { CategoryTreeReader } from '../ports/category-tree.reader';
import {
  CategoryTreeUnavailableError,
  MAX_TREE_NODES,
  liveCategoryTree,
} from '../../domain/category-tree';

/**
 * One activity a seller may choose: the id, the code, the name in each locale and the names of
 * the departments (the categories it links) in the Market's default locale, which the shop shows
 * too. `departments` is null when the category tree could not be read; a linked category that is
 * not live (hidden, retired, under a hidden one) is left out.
 */
export interface OwnBusinessActivityChoice {
  readonly id: string;
  readonly code: string;
  readonly names: Readonly<Record<string, string>>;
  readonly departments: readonly string[] | null;
}

export interface OwnBusinessActivitiesAnswer {
  readonly items: readonly OwnBusinessActivityChoice[];
  /** The Market's default locale: the name shown when the seller's own language has none. */
  readonly defaultLocale: string;
}

export type OwnBusinessActivitiesFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

export interface OwnBusinessActivitiesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly activityReader: BusinessActivityReader;
  readonly policy: CatalogMarketPolicy;
  readonly treeReader: CategoryTreeReader;
}

/**
 * `own-business-activities.list` (BUG-012 step 2; ADR-0040 decision 4): the ACTIVE business
 * activities of the Market that a seller may choose while setting up the account, and the ones
 * the Store profile card shows (phase 3). Seller population only (`catalog.own-product.edit`,
 * allowed while the seller is not approved). Ids, codes, names and the names of the departments
 * the activity opens (public category names): no category id, scope rule or description. One
 * read-only unit; a failed activity read is `access.unavailable`, never an empty list read as
 * "no activity exists"; a failed tree read only leaves `departments` null.
 */
export class OwnBusinessActivities extends UseCase<
  Record<string, never>,
  OwnBusinessActivitiesAnswer,
  OwnBusinessActivitiesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-business-activities',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_EDIT.key] },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnBusinessActivitiesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<OwnBusinessActivitiesAnswer, OwnBusinessActivitiesFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'seller') {
      return err({ code: 'access.denied' });
    }
    const defaultLocale = this.deps.policy.locales(market).default;
    try {
      const read = await this.deps.unitOfWork.run<
        readonly OwnBusinessActivityChoice[],
        OwnBusinessActivitiesFailure
      >(
        market,
        async () => {
          const active = await this.deps.activityReader.listActive(market);
          const names =
            active.length === 0
              ? new Map<Id<'Category'>, string>()
              : await this.#categoryNames(market);
          return ok(
            active.map((state) => ({
              id: state.id,
              code: state.code,
              names: Object.fromEntries(state.names.map((entry) => [entry.locale, entry.name])),
              departments:
                names === null
                  ? null
                  : state.categoryIds
                      .map((id) => names.get(id))
                      .filter((name) => name !== undefined),
            })),
          );
        },
        { readOnly: true },
      );
      return read.ok ? ok({ items: read.value, defaultLocale }) : err(read.error);
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }

  /** The live categories' names in the default locale, or null when the tree cannot be built. */
  async #categoryNames(market: MarketContext): Promise<ReadonlyMap<Id<'Category'>, string> | null> {
    try {
      const nodes = await this.deps.treeReader.nodes(market, MAX_TREE_NODES + 1);
      const live = liveCategoryTree(nodes, this.deps.policy.locales(market).default);
      return new Map(live.map((category) => [category.id, category.name]));
    } catch (error) {
      if (error instanceof CategoryTreeUnavailableError) return null;
      throw error;
    }
  }
}
