import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_TREE_NODES,
  liveCategoryTree,
  type StoredCategoryNode,
} from '../../domain/category-tree';
import type { BusinessActivityRepository } from '../ports/business-activity.repository';
import type { CategoryTreeReader } from '../ports/category-tree.reader';
import type { SellerActivityReader } from '../ports/seller-activity.reader';
import type { SellerCategoryExceptionRepository } from '../ports/seller-category-exception.repository';

/** The platform categories a seller may pick and save: ids only. */
export type AllowedCategoryIds = ReadonlySet<Id<'Category'>>;

/** The activities, their links or the tree could not be read: no category is allowed. */
export interface AllowedCategoryIdsUnavailable {
  readonly code: 'access.unavailable';
}

export interface SellerCategoryScopeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sellerActivities: SellerActivityReader;
  readonly activities: Pick<BusinessActivityRepository, 'findById'>;
  readonly treeReader: Pick<CategoryTreeReader, 'nodes'>;
  /** The admin's per-seller category exceptions (business activities v2 phase 4). */
  readonly categoryExceptions: Pick<SellerCategoryExceptionRepository, 'liveCategoryIds'>;
  readonly clock: Clock;
}

/**
 * Every live category at or below one of `linkedIds` (pure). The structure is the live tree's
 * (`liveCategoryTree`: a merged ancestor is followed to the one it went into, an archived one is
 * skipped), except that a hidden category counts here as a link in the chain, so a hidden node
 * under a linked category stays inside the scope (whether it may be offered or saved is the other
 * rules' business). A linked id that is not live adds nothing. A merged category whose merge chain
 * ends in a category inside the scope is in the scope too: a merge moves the children but not the
 * products, so a published revision can still name the merged id (business activities v2, PR 1920).
 * It is never offered as a choice (choices come from the live tree). A tree that cannot be built
 * throws `CategoryTreeUnavailableError`.
 */
export function categoryIdsAtOrBelow(
  nodes: readonly StoredCategoryNode[],
  linkedIds: Iterable<Id<'Category'>>,
): AllowedCategoryIds {
  // Names are not read here; every node gets one so none is dropped for a missing name.
  const structural = nodes.map((node): StoredCategoryNode => ({
    ...node,
    status: node.status === 'hidden' ? 'active' : node.status,
    names: [{ locale: 'und', name: node.id }],
  }));
  const live = liveCategoryTree(structural, 'und');
  const children = new Map<Id<'Category'>, Id<'Category'>[]>();
  const liveIds = new Set<Id<'Category'>>();
  for (const category of live) {
    liveIds.add(category.id);
    if (category.parentId === null) continue;
    const list = children.get(category.parentId) ?? [];
    list.push(category.id);
    children.set(category.parentId, list);
  }
  const allowed = new Set<Id<'Category'>>();
  const queue = [...linkedIds].filter((id) => liveIds.has(id));
  while (queue.length > 0) {
    const id = queue.pop()!;
    if (allowed.has(id)) continue;
    allowed.add(id);
    queue.push(...(children.get(id) ?? []));
  }
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) {
    if (node.status !== 'merged') continue;
    let target = node.mergedIntoId;
    // Bounded by the tree size, so a stored cycle cannot loop.
    for (let hops = 0; target !== null && hops < nodes.length; hops += 1) {
      const next = byId.get(target);
      if (next === undefined || next.status !== 'merged') break;
      target = next.mergedIntoId;
    }
    if (target !== null && allowed.has(target)) allowed.add(node.id);
  }
  return allowed;
}

/**
 * The category scope of a seller (owner decision 2026-10-31): a seller may pick and save only
 * categories inside the business activities assigned to them. One entry point,
 * {@link SellerCategoryScope.allowedCategoryIdsForSeller}, shared by the seller category picker,
 * the seller submit, the category proposal and (later) the seller's platform-product search.
 * An internal service: it declares no access rule; its callers have checked theirs.
 */
export class SellerCategoryScope {
  constructor(private readonly deps: SellerCategoryScopeDependencies) {}

  /**
   * The ids of every category at or below a level 1-2 category linked to one of the seller's
   * ACTIVE business activities, or opened for the seller by an admin's category exception that has
   * not ended (business activities v2 phase 4; children inherit both). A seller with no activity
   * and no exception, or with inactive activities only, gets the empty set. Fail closed: the seller's assignment, an activity or the
   * tree that cannot be read is `access.unavailable`, never "every category".
   *
   * Opens its own read-only unit after asking `sellers`, so call it outside any unit (units do not
   * nest), with the seller's own context (or the system actor's, for a job).
   */
  async allowedCategoryIdsForSeller(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<AllowedCategoryIds, AllowedCategoryIdsUnavailable>> {
    return this.#idsFor(
      context,
      sellerId,
      await this.deps.sellerActivities.activityIdsOf(context, sellerId),
    );
  }

  /**
   * The same scope from the activities the acting seller ASKED for, for the category picker of a
   * seller that drafts before approval (ADR-0071 decision 2, point 6). Only a caller whom the
   * drafting contract answered `drafting` uses it; the submit always asks
   * {@link allowedCategoryIdsForSeller}, so a category outside the approved activities is refused
   * there. Fail closed and outside any unit, as above.
   */
  async requestedCategoryIdsForSeller(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<AllowedCategoryIds, AllowedCategoryIdsUnavailable>> {
    return this.#idsFor(
      context,
      sellerId,
      await this.deps.sellerActivities.requestedActivityIds(context),
    );
  }

  async #idsFor(
    context: CallContext,
    sellerId: Id<'Seller'>,
    activityIds: Result<readonly Id<'BusinessActivity'>[], AllowedCategoryIdsUnavailable>,
  ): Promise<Result<AllowedCategoryIds, AllowedCategoryIdsUnavailable>> {
    const unavailable = err({ code: 'access.unavailable' as const });
    if (!activityIds.ok) return unavailable;
    const { market } = context;
    try {
      const read = await this.deps.unitOfWork.run(
        market,
        async () => {
          const linked = new Set<Id<'Category'>>();
          for (const activityId of new Set(activityIds.value)) {
            const activity = await this.deps.activities.findById(market, activityId);
            // An unknown activity, another Market's and an inactive one all add nothing.
            if (activity === null || activity.status !== 'active') continue;
            for (const categoryId of activity.categoryIds) linked.add(categoryId);
          }
          const now = this.deps.clock.now();
          for (const categoryId of await this.deps.categoryExceptions.liveCategoryIds(
            market,
            sellerId,
            now,
          )) {
            linked.add(categoryId);
          }
          if (linked.size === 0) return ok({ linked, nodes: [] });
          const nodes = await this.deps.treeReader.nodes(market, MAX_TREE_NODES + 1);
          return ok({ linked, nodes });
        },
        { readOnly: true },
      );
      if (!read.ok) return unavailable;
      if (read.value.linked.size === 0) return ok(new Set());
      return ok(categoryIdsAtOrBelow(read.value.nodes, read.value.linked));
    } catch {
      // A tree that cannot be built (CategoryTreeUnavailableError) or any read fault.
      return unavailable;
    }
  }
}
