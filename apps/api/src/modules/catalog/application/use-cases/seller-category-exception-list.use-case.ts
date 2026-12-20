import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BUSINESS_ACTIVITY_READ } from '../../contracts/permissions';
import { activityTreeOf } from '../business-activities/activity-reach';
import { adminAccountOf, closedInput } from '../business-activities/business-activity-views';
import {
  isLive,
  sellerIdOf,
  SELLER_EXCEPTIONS_MAX,
  type SellerCategoryExceptionRecord,
} from '../business-activities/seller-category-exceptions';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { CategoryTreeReader } from '../ports/category-tree.reader';
import type { SellerCategoryExceptionRepository } from '../ports/seller-category-exception.repository';

/** One exception as the seller page's Activities card shows it. */
export interface SellerCategoryExceptionView {
  readonly id: string;
  readonly categoryId: string;
  /** In the Market's default locale; null when the category is no longer live (archived, merged). */
  readonly categoryName: string | null;
  /** The department's name for a level 2 category; null for a department or a category not live. */
  readonly parentName: string | null;
  /** 0 for a department, 1 for a category under it; null when the category is no longer live. */
  readonly depth: number | null;
  readonly reason: string;
  /** ISO 8601 instant; null = until removed. */
  readonly endsAt: string | null;
  /** False once `endsAt` has passed: it no longer widens the seller's scope. */
  readonly live: boolean;
  readonly addedAt: string;
  readonly addedBy: {
    readonly kind: 'member' | 'platform';
    readonly displayName: string | null;
  } | null;
}

export interface SellerCategoryExceptionListOutput {
  readonly items: readonly SellerCategoryExceptionView[];
  /** How many a seller may hold (the Add button stops there). */
  readonly max: number;
}

export type SellerCategoryExceptionListFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'seller.not-found' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    };

export interface SellerCategoryExceptionListDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly categoryExceptions: Pick<SellerCategoryExceptionRepository, 'listForSeller'>;
  readonly treeReader: Pick<CategoryTreeReader, 'nodes'>;
  readonly policy: Pick<CatalogMarketPolicy, 'locales'>;
  readonly actors: ChangeActorSource;
  readonly clock: Clock;
}

/**
 * `catalog.seller-category-exception-list` (business activities v2 phase 4; FE-167): the category
 * exceptions of one seller, ended ones too, oldest first, with the category's name and level and
 * the admin who added each. Rule `catalog.business-activity.read`, admin population. A malformed
 * seller id is `seller.not-found`; a seller with none answers an empty list. A tree that cannot be
 * built is `access.unavailable`; an admin whose name cannot be read shows without one.
 */
export class SellerCategoryExceptionList extends UseCase<
  Record<string, unknown>,
  SellerCategoryExceptionListOutput,
  SellerCategoryExceptionListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.seller-category-exception-list',
    rule: { kind: 'permissions', allOf: [CATALOG_BUSINESS_ACTIVITY_READ.key] },
  };

  readonly #logger = new Logger('SellerCategoryExceptionList');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerCategoryExceptionListDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<SellerCategoryExceptionListOutput, SellerCategoryExceptionListFailure>> {
    const result = await this.#list(context, input);
    this.#logger.log({
      msg: 'catalog.seller-category-exception-list',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #list(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<SellerCategoryExceptionListOutput, SellerCategoryExceptionListFailure>> {
    if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['sellerId']);
    if (!body.ok) return body;
    const sellerId = sellerIdOf(body.value['sellerId']);
    if (sellerId === null) return err({ code: 'seller.not-found' });
    const { market } = context;
    const read = await this.deps.unitOfWork.run<
      {
        readonly records: readonly SellerCategoryExceptionRecord[];
        readonly tree: Awaited<ReturnType<typeof activityTreeOf>>;
      },
      never
    >(
      market,
      async () => {
        const records = await this.deps.categoryExceptions.listForSeller(market, sellerId);
        const tree = records.length === 0 ? null : await activityTreeOf(market, this.deps);
        return ok({ records, tree });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    const { records, tree } = read.value;
    if (records.length === 0) return ok({ items: [], max: SELLER_EXCEPTIONS_MAX });
    if (tree === null) return err({ code: 'access.unavailable' });
    const live = new Map(tree.live.map((category) => [category.id as string, category]));

    const labels = new Map<string, { kind: 'member' | 'platform'; displayName: string | null }>();
    const accountIds = [...new Set(records.map((record) => record.createdByAccountId))];
    try {
      for (const [accountId, label] of await this.deps.actors.labelsOf(context, accountIds)) {
        labels.set(accountId, label);
      }
    } catch {
      // The list still shows; the admin's name is left out rather than guessed.
    }

    const now = this.deps.clock.now();
    const items = records.map((record): SellerCategoryExceptionView => {
      const category = live.get(record.categoryId);
      const parent =
        category?.parentId === null || category === undefined
          ? undefined
          : live.get(category.parentId);
      return {
        id: record.id,
        categoryId: record.categoryId,
        categoryName: category?.name ?? null,
        parentName: parent?.name ?? null,
        depth: category?.depth ?? null,
        reason: record.reason,
        endsAt: record.endsAt?.toString() ?? null,
        live: isLive(record, now),
        addedAt: record.createdAt.toString(),
        addedBy: labels.get(record.createdByAccountId) ?? null,
      };
    });
    return ok({ items, max: SELLER_EXCEPTIONS_MAX });
  }
}
