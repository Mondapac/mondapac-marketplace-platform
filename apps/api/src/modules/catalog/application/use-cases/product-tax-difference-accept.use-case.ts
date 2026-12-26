import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  StaleAggregateError,
  TransactionConflictError,
} from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_PRODUCT_APPROVE } from '../../contracts/permissions';
import { ProductTaxDifferenceAcceptedAudit } from '../../domain/audit';
import {
  countingAcceptance,
  productTaxCheck,
  taxReasonOf,
  type AcceptedTaxPair,
} from '../../domain/product-tax';
import { closedInput } from '../categories/category-admin-views';
import { editorAccountOf } from '../categories/category-editor';
import { readTaxDefaults, type TaxDefaultsDependencies } from '../categories/category-tax-rules';
import { invalid } from '../own-reads/own-reads.shared';
import type {
  NewTaxAcceptance,
  ProductTaxAcceptanceStore,
} from '../ports/product-tax-acceptance.store';
import { productIdOf } from '../products/product-lifecycle';
import {
  TAX_DIFFERENCE_MAX,
  taxDifferenceOutput,
  type TaxDifferenceFailure,
  type TaxDifferenceOutput,
} from '../products/product-tax-differences';

export { TAX_DIFFERENCE_MAX };

export interface ProductTaxDifferenceAcceptInput {
  readonly [key: string]: unknown;
}

export interface ProductTaxDifferenceAcceptDependencies extends TaxDefaultsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly taxAcceptances: ProductTaxAcceptanceStore;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

interface SeenDifference extends AcceptedTaxPair {
  readonly productId: Id<'Product'>;
}

const TAX_CODE = /^[a-z][a-z0-9_-]{0,63}$/;

/** The closed list, by the two tax categories the admin saw; each product once over all of it. */
function differencesOf(raw: unknown): Result<readonly SeenDifference[], TaxDifferenceFailure> {
  if (!Array.isArray(raw) || raw.length === 0) return invalid('differences', 'length');
  const seen: SeenDifference[] = [];
  for (const [index, entry] of (raw as unknown[]).entries()) {
    const at = `differences.${index}`;
    const group = closedInput(entry, ['taxCategoryCode', 'categoryTaxCode', 'productIds']);
    if (!group.ok) return invalid(at, 'type');
    const { taxCategoryCode, categoryTaxCode, productIds } = group.value;
    if (typeof taxCategoryCode !== 'string' || !TAX_CODE.test(taxCategoryCode)) {
      return invalid(`${at}.taxCategoryCode`, 'format');
    }
    if (typeof categoryTaxCode !== 'string' || !TAX_CODE.test(categoryTaxCode)) {
      return invalid(`${at}.categoryTaxCode`, 'format');
    }
    if (!Array.isArray(productIds) || productIds.length === 0) {
      return invalid(`${at}.productIds`, 'length');
    }
    if (seen.length + productIds.length > TAX_DIFFERENCE_MAX) {
      return err({ code: 'batch.too-large', max: TAX_DIFFERENCE_MAX });
    }
    for (const value of productIds as unknown[]) {
      const productId = productIdOf(value);
      if (productId === null) return invalid(`${at}.productIds`, 'format');
      seen.push({ productId, taxCategoryCode, categoryTaxCode });
    }
  }
  if (new Set(seen.map((item) => item.productId)).size !== seen.length) {
    return invalid('differences', 'duplicate');
  }
  return ok(seen);
}

/**
 * `product-tax-differences.accept` (ADR-0073 decision 8; tax section PR 1.5): an admin accepts that
 * products carry another tax category than their category gives, up to
 * {@link TAX_DIFFERENCE_MAX} at a time with one reason (as long as a reviewer's). The products
 * come by the two tax categories the admin saw; one that carries another pair by now is skipped
 * (`tax.changed`), as is one that is not published (`product.not-published`), is accepted already
 * (`tax.already-accepted`) or has a tax category the Market no longer offers (`tax.not-offered`,
 * which only a correction solves). An id of no product of the Market refuses the whole request.
 * An acceptance covers exactly the pair it names: a later change of the product's tax category or
 * of its category's value shows the product as different again. No product changes. One unit
 * stores the acceptances and an audit entry for each. Rule: the key `catalog.product.approve`, as
 * for the same decision on the review page; refused in an acting-as session.
 */
export class ProductTaxDifferenceAccept extends UseCase<
  ProductTaxDifferenceAcceptInput,
  TaxDifferenceOutput,
  TaxDifferenceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.product-tax-difference-accept',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProductTaxDifferenceAcceptDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ProductTaxDifferenceAcceptInput,
  ): Promise<Result<TaxDifferenceOutput, TaxDifferenceFailure>> {
    const accountId = editorAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['differences', 'reason']);
    if (!body.ok) return body;
    const seen = differencesOf(body.value['differences']);
    if (!seen.ok) return seen;
    const parsed = taxReasonOf(body.value['reason']);
    if (!parsed.ok) return invalid('reason', 'invalid');
    const { reason } = parsed;
    if (reason === null) return invalid('reason', 'required');
    const { market } = context;
    const { deps } = this;
    const ids = seen.value.map((item) => item.productId);
    try {
      return await deps.unitOfWork.run<TaxDifferenceOutput, TaxDifferenceFailure>(
        market,
        async () => {
          const facts = new Map(
            (await deps.taxAcceptances.facts(market, ids)).map((fact) => [fact.productId, fact]),
          );
          if (ids.some((id) => !facts.has(id))) return err({ code: 'product.not-found' } as const);
          const defaultOf = await readTaxDefaults(deps, market);
          if (defaultOf === null) return err({ code: 'access.unavailable' } as const);
          const offered = deps.policy.taxCategoryCodes(market);
          const skipped = new Map<string, string>();
          const accepted: NewTaxAcceptance[] = [];
          for (const { productId, taxCategoryCode, categoryTaxCode } of seen.value) {
            const { published, accepted: open } = facts.get(productId)!;
            if (published === null) {
              skipped.set(productId, 'product.not-published');
              continue;
            }
            const now = published.categoryId === null ? null : defaultOf(published.categoryId);
            const check = productTaxCheck(
              published.taxCategoryCode,
              now,
              countingAcceptance(open, offered),
            );
            if (published.taxCategoryCode !== taxCategoryCode || now !== categoryTaxCode) {
              skipped.set(productId, 'tax.changed');
            } else if (check === 'accepted') {
              skipped.set(productId, 'tax.already-accepted');
            } else if (check !== 'differs') {
              skipped.set(productId, 'tax.changed');
            } else if (!offered.includes(taxCategoryCode)) {
              skipped.set(productId, 'tax.not-offered');
            } else {
              accepted.push({
                id: deps.ids.next<'ProductTaxAcceptance'>(),
                productId,
                revisionId: published.revisionId,
                taxCategoryCode,
                categoryTaxCode,
                reason,
                source: 'list',
                replaces: open?.id ?? null,
              });
            }
          }
          if (accepted.length > 0) {
            await deps.taxAcceptances.accept(market, accepted, accountId, deps.clock.now());
          }
          for (const { id, productId } of accepted) {
            await deps.audit.record(
              context,
              ProductTaxDifferenceAcceptedAudit.entry(productId, {
                after: { acceptanceId: id, reasonGiven: true },
              }),
            );
          }
          return ok(taxDifferenceOutput(ids, skipped));
        },
      );
    } catch (error) {
      if (error instanceof TransactionConflictError || error instanceof StaleAggregateError) {
        return err({ code: 'conflict.retry' });
      }
      return err({ code: 'access.unavailable' });
    }
  }
}
