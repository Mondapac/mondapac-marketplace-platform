import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TransactionConflictError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_PRODUCT_APPROVE } from '../../contracts/permissions';
import { ProductTaxDifferenceReopenedAudit } from '../../domain/audit';
import { closedInput } from '../categories/category-admin-views';
import { editorAccountOf } from '../categories/category-editor';
import { invalid } from '../own-reads/own-reads.shared';
import type { ProductTaxAcceptanceStore } from '../ports/product-tax-acceptance.store';
import { productIdOf } from '../products/product-lifecycle';
import {
  TAX_DIFFERENCE_MAX,
  taxDifferenceOutput,
  type TaxDifferenceFailure,
  type TaxDifferenceOutput,
} from '../products/product-tax-differences';

export interface ProductTaxDifferenceReopenInput {
  readonly [key: string]: unknown;
}

export interface ProductTaxDifferenceReopenDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly taxAcceptances: Pick<ProductTaxAcceptanceStore, 'facts' | 'reopen'>;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

/**
 * `product-tax-differences.reopen` (tax section PR 1.5): an admin takes accepted tax differences
 * back, up to {@link TAX_DIFFERENCE_MAX} products at a time, so the products show as different
 * again. The ended acceptance stays as history; a product without an open one is skipped
 * (`tax.not-accepted`), and an id of no product of the Market refuses the whole request. No product
 * changes. One unit, with an audit entry for each product. Rule: the key `catalog.product.approve`;
 * refused in an acting-as session.
 */
export class ProductTaxDifferenceReopen extends UseCase<
  ProductTaxDifferenceReopenInput,
  TaxDifferenceOutput,
  TaxDifferenceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.product-tax-difference-reopen',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProductTaxDifferenceReopenDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ProductTaxDifferenceReopenInput,
  ): Promise<Result<TaxDifferenceOutput, TaxDifferenceFailure>> {
    const accountId = editorAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['productIds']);
    if (!body.ok) return body;
    const raw = body.value['productIds'];
    if (!Array.isArray(raw) || raw.length === 0) return invalid('productIds', 'length');
    if (raw.length > TAX_DIFFERENCE_MAX) {
      return err({ code: 'batch.too-large', max: TAX_DIFFERENCE_MAX });
    }
    const ids: Id<'Product'>[] = [];
    for (const value of raw as unknown[]) {
      const id = productIdOf(value);
      if (id === null) return invalid('productIds', 'format');
      ids.push(id);
    }
    if (new Set(ids).size !== ids.length) return invalid('productIds', 'duplicate');
    const { market } = context;
    const { deps } = this;
    try {
      return await deps.unitOfWork.run<TaxDifferenceOutput, TaxDifferenceFailure>(
        market,
        async () => {
          const known = await deps.taxAcceptances.facts(market, ids);
          if (known.length !== ids.length) return err({ code: 'product.not-found' } as const);
          const ended = await deps.taxAcceptances.reopen(market, ids, accountId, deps.clock.now());
          for (const id of ids) {
            const acceptanceId = ended.get(id);
            if (acceptanceId === undefined) continue;
            await deps.audit.record(
              context,
              ProductTaxDifferenceReopenedAudit.entry(id, { before: { acceptanceId } }),
            );
          }
          return ok(
            taxDifferenceOutput(
              ids,
              new Map(ids.filter((id) => !ended.has(id)).map((id) => [id, 'tax.not-accepted'])),
            ),
          );
        },
      );
    } catch (error) {
      if (error instanceof TransactionConflictError) return err({ code: 'conflict.retry' });
      return err({ code: 'access.unavailable' });
    }
  }
}
