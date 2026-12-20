import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BUSINESS_ACTIVITY_EDIT } from '../../contracts/permissions';
import { SellerCategoryExceptionRemovedAudit } from '../../domain/audit';
import { adminAccountOf, closedInput } from '../business-activities/business-activity-views';
import { exceptionIdOf, sellerIdOf } from '../business-activities/seller-category-exceptions';
import type { SellerCategoryExceptionRepository } from '../ports/seller-category-exception.repository';

export interface SellerCategoryExceptionRemoveOutput {
  readonly removed: true;
}

export type SellerCategoryExceptionRemoveFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'category-exception.not-found' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

export interface SellerCategoryExceptionRemoveDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly categoryExceptions: Pick<SellerCategoryExceptionRepository, 'remove'>;
  readonly audit: AuditWriter;
}

/**
 * `catalog.seller-category-exception-remove` (business activities v2 phase 4; FE-167): an admin
 * removes one category exception of a seller, live or ended. The seller's scope narrows at once;
 * Offers and products the seller already has are not touched (ADR-0040 obligation 1), the rule
 * bites at their next submit or create. An unknown id, or one of another seller or Market, is
 * `category-exception.not-found`. One unit: the row is deleted and one audit row written. Rule
 * `catalog.business-activity.edit`, admin population; the route asks a fresh two-step code.
 */
export class SellerCategoryExceptionRemove extends UseCase<
  Record<string, unknown>,
  SellerCategoryExceptionRemoveOutput,
  SellerCategoryExceptionRemoveFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.seller-category-exception-remove',
    rule: { kind: 'permissions', allOf: [CATALOG_BUSINESS_ACTIVITY_EDIT.key] },
  };

  readonly #logger = new Logger('SellerCategoryExceptionRemove');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerCategoryExceptionRemoveDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<SellerCategoryExceptionRemoveOutput, SellerCategoryExceptionRemoveFailure>> {
    const result = await this.#remove(context, input);
    this.#logger.log({
      msg: 'catalog.seller-category-exception-remove',
      code: result.ok ? 'removed' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #remove(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<SellerCategoryExceptionRemoveOutput, SellerCategoryExceptionRemoveFailure>> {
    if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['sellerId', 'exceptionId']);
    if (!body.ok) return body;
    const sellerId = sellerIdOf(body.value['sellerId']);
    const exceptionId = exceptionIdOf(body.value['exceptionId']);
    if (sellerId === null || exceptionId === null) {
      return err({ code: 'category-exception.not-found' });
    }
    const { deps } = this;
    const { market } = context;
    return deps.unitOfWork.run<
      SellerCategoryExceptionRemoveOutput,
      SellerCategoryExceptionRemoveFailure
    >(market, async () => {
      const removed = await deps.categoryExceptions.remove(market, sellerId, exceptionId);
      if (removed === null) return err({ code: 'category-exception.not-found' });
      await deps.audit.record(
        context,
        SellerCategoryExceptionRemovedAudit.entry(removed.id, {
          before: {
            sellerId: removed.sellerId,
            categoryId: removed.categoryId,
            endsAt: removed.endsAt,
          },
        }),
      );
      return ok({ removed: true as const });
    });
  }
}
