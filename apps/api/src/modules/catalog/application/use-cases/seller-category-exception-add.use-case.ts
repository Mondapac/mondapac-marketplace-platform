import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BUSINESS_ACTIVITY_EDIT } from '../../contracts/permissions';
import { SellerCategoryExceptionAddedAudit } from '../../domain/audit';
import { checkLinkedCategories } from '../business-activities/activity-categories';
import { adminAccountOf, closedInput } from '../business-activities/business-activity-views';
import {
  isLive,
  parseExceptionAdd,
  sellerIdOf,
  SELLER_EXCEPTIONS_MAX,
  type SellerCategoryExceptionRecord,
} from '../business-activities/seller-category-exceptions';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { CategoryTreeReader } from '../ports/category-tree.reader';
import type { SellerCategoryExceptionRepository } from '../ports/seller-category-exception.repository';
import type { SellerNamesReader } from '../ports/seller-names.reader';

export interface SellerCategoryExceptionAddOutput {
  /** The new exceptions' ids, in the order of `categoryIds`. */
  readonly ids: readonly string[];
}

export type SellerCategoryExceptionAddFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'seller.not-found' }
  | { readonly code: 'category-exception.limit'; readonly max: number }
  | { readonly code: 'category-exception.exists' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

export interface SellerCategoryExceptionAddDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly categoryExceptions: SellerCategoryExceptionRepository;
  readonly treeReader: CategoryTreeReader;
  readonly policy: CatalogMarketPolicy;
  readonly sellerNames: SellerNamesReader;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/**
 * `catalog.seller-category-exception-add` (business activities v2 phase 4; FE-167): an admin opens
 * 1 to 10 category branches for one seller outside the seller's business activities, with a reason
 * (1 to 300 characters) and an optional end. Each category must be a live category of the Market on
 * level 1 or 2 (as an activity link; `unknown` or `too-deep` on its index). A category the seller
 * already holds open is `already-open` on its index; an ended one is replaced. A seller holds at
 * most {@link SELLER_EXCEPTIONS_MAX} (`category-exception.limit`). The seller must be known with an
 * approved store (`seller.not-found` otherwise). One unit: the rows and one audit row each (ids and
 * the end only; the reason stays in the row). A second admin adding the same category meanwhile is
 * `category-exception.exists` and nothing is written. Rule `catalog.business-activity.edit`, admin
 * population; the route asks a fresh two-step code (`catalog.seller-category-exception.change`).
 * Two adds for one seller at the same moment may pass the cap by the size of one add (accepted).
 */
export class SellerCategoryExceptionAdd extends UseCase<
  Record<string, unknown>,
  SellerCategoryExceptionAddOutput,
  SellerCategoryExceptionAddFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.seller-category-exception-add',
    rule: { kind: 'permissions', allOf: [CATALOG_BUSINESS_ACTIVITY_EDIT.key] },
  };

  readonly #logger = new Logger('SellerCategoryExceptionAdd');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerCategoryExceptionAddDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<SellerCategoryExceptionAddOutput, SellerCategoryExceptionAddFailure>> {
    const result = await this.#add(context, input);
    this.#logger.log({
      msg: 'catalog.seller-category-exception-add',
      code: result.ok ? 'added' : result.error.code,
      count: result.ok ? result.value.ids.length : 0,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #add(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<SellerCategoryExceptionAddOutput, SellerCategoryExceptionAddFailure>> {
    const accountId = adminAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['sellerId', 'categoryIds', 'reason', 'endsAt']);
    if (!body.ok) return body;
    const sellerId = sellerIdOf(body.value['sellerId']);
    if (sellerId === null) return err({ code: 'seller.not-found' });
    const parsed = parseExceptionAdd(body.value, this.deps.clock.now());
    if (!parsed.ok) return parsed;
    const request = parsed.value;

    // Sellers opens a read-only unit of its own, so no unit is open while asking.
    const names = await this.deps.sellerNames.storeNames(context, [sellerId]);
    if (!names.has(sellerId)) return err({ code: 'seller.not-found' });

    const { deps } = this;
    const { market } = context;
    return deps.unitOfWork.run<SellerCategoryExceptionAddOutput, SellerCategoryExceptionAddFailure>(
      market,
      async () => {
        const checked = await checkLinkedCategories(market, request.categoryIds, deps);
        if (!checked.ok) return checked;
        const now = deps.clock.now();
        await deps.categoryExceptions.removeEnded(market, sellerId, request.categoryIds, now);
        const held = await deps.categoryExceptions.listForSeller(market, sellerId);
        const open = new Set<string>(
          held.filter((record) => isLive(record, now)).map((record) => record.categoryId),
        );
        const taken = request.categoryIds.flatMap((id, index) =>
          open.has(id) ? [{ path: `categoryIds.${index}`, code: 'already-open' }] : [],
        );
        if (taken.length > 0) return err({ code: 'validation.failed', fields: taken });
        if (held.length + request.categoryIds.length > SELLER_EXCEPTIONS_MAX) {
          return err({ code: 'category-exception.limit', max: SELLER_EXCEPTIONS_MAX });
        }
        const records = request.categoryIds.map((categoryId): SellerCategoryExceptionRecord => ({
          id: deps.ids.next<'SellerCategoryException'>(),
          sellerId,
          categoryId,
          reason: request.reason,
          endsAt: request.endsAt,
          createdByAccountId: accountId,
          createdAt: now,
        }));
        const written = await deps.categoryExceptions.add(market, records);
        // Another admin added one of them meanwhile: the unit commits nothing.
        if (written !== records.length) return err({ code: 'category-exception.exists' });
        for (const record of records) {
          await deps.audit.record(
            context,
            SellerCategoryExceptionAddedAudit.entry(record.id, {
              after: {
                sellerId: record.sellerId,
                categoryId: record.categoryId,
                endsAt: record.endsAt,
              },
            }),
          );
        }
        return ok({ ids: records.map((record) => record.id) });
      },
    );
  }
}
