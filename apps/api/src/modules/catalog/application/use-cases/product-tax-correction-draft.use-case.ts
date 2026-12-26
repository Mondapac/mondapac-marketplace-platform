import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_TAX_CATEGORY_OVERRIDE } from '../../contracts/permissions';
import { taxDiffers, taxReasonOf } from '../../domain/product-tax';
import {
  TAX_CORRECTION_DRAFT_MINUTES,
  TAX_CORRECTION_MAX,
  taxCorrectionSubject,
  type TaxCorrectionLine,
  type TaxCorrectionSkip,
} from '../../domain/product-tax-correction';
import { closedInput } from '../categories/category-admin-views';
import { editorAccountOf } from '../categories/category-editor';
import {
  readTaxDefaults,
  secondAdminMissing,
  type TaxDefaultsDependencies,
} from '../categories/category-tax-rules';
import { invalid } from '../own-reads/own-reads.shared';
import type { ProductTaxCorrectionStore } from '../ports/product-tax-correction.store';
import type { TaxSecondAdmin } from '../ports/tax-second-admin';
import { productIdOf } from '../products/product-lifecycle';
import {
  countSkips,
  taxCorrectionDigest,
  taxCorrectionGroups,
  type TaxCorrectionDraftView,
  type TaxCorrectionFailure,
} from '../products/product-tax-corrections';

export interface ProductTaxCorrectionDraftDependencies extends TaxDefaultsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly taxCorrections: Pick<ProductTaxCorrectionStore, 'products' | 'add'>;
  readonly secondAdmin: TaxSecondAdmin;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

function productIdsOf(raw: unknown): Result<readonly Id<'Product'>[], TaxCorrectionFailure> {
  if (!Array.isArray(raw) || raw.length === 0) return invalid('productIds', 'length');
  if (raw.length > TAX_CORRECTION_MAX) {
    return err({ code: 'batch.too-large', max: TAX_CORRECTION_MAX });
  }
  const ids: Id<'Product'>[] = [];
  for (const value of raw as unknown[]) {
    const id = productIdOf(value);
    if (id === null) return invalid('productIds', 'format');
    ids.push(id);
  }
  return new Set(ids).size === ids.length ? ok(ids) : invalid('productIds', 'duplicate');
}

/**
 * `product-tax-correction.draft` (catalog design 4.3; ADR-0073 decisions 8 and 10.1; tax section PR
 * 1.6): prepares a batch that gives sellers' products another tax category, one product or up to
 * {@link TAX_CORRECTION_MAX}: the one each product's category gives (`target: 'category'`) or one
 * of the Market's for all (`target: 'tax-category'`). It stores, with the reason, exactly what the
 * admin is shown: each product's published revision and tax category, and the tax category it gets.
 * No product changes. Products that cannot be corrected are left out and counted by why; when none
 * is left nothing is stored. An id of no product of the Market refuses the whole request. Rule: the
 * protected key `catalog.tax-category.override`; refused in an acting-as session and while a second
 * admin is required.
 */
export class ProductTaxCorrectionDraft extends UseCase<
  Record<string, unknown>,
  TaxCorrectionDraftView,
  TaxCorrectionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.product-tax-correction-draft',
    rule: { kind: 'permissions', allOf: [CATALOG_TAX_CATEGORY_OVERRIDE.key] },
  };

  readonly #logger = new Logger('ProductTaxCorrectionDraft');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProductTaxCorrectionDraftDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<TaxCorrectionDraftView, TaxCorrectionFailure>> {
    const accountId = editorAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['productIds', 'target', 'taxCategoryCode', 'reason']);
    if (!body.ok) return body;
    const { market } = context;
    const { deps } = this;
    const ids = productIdsOf(body.value['productIds']);
    if (!ids.ok) return ids;
    const { target, taxCategoryCode } = body.value;
    if (target !== 'category' && target !== 'tax-category') return invalid('target', 'unknown');
    const offered = deps.policy.taxCategoryCodes(market);
    if (target === 'category' && taxCategoryCode !== undefined) {
      return invalid('taxCategoryCode', 'unknown');
    }
    if (
      target === 'tax-category' &&
      (typeof taxCategoryCode !== 'string' || !offered.includes(taxCategoryCode))
    ) {
      return invalid('taxCategoryCode', 'unknown');
    }
    const chosen = target === 'category' ? null : (taxCategoryCode as string);
    const parsed = taxReasonOf(body.value['reason']);
    if (!parsed.ok) return invalid('reason', 'invalid');
    const { reason } = parsed;
    if (reason === null) return invalid('reason', 'required');
    if (await secondAdminMissing(deps, context, accountId)) {
      return err({ code: 'tax.second-admin-no-step' });
    }
    try {
      return await deps.unitOfWork.run<TaxCorrectionDraftView, TaxCorrectionFailure>(
        market,
        async () => {
          const found = new Map(
            (await deps.taxCorrections.products(market, ids.value)).map((row) => [
              row.productId,
              row,
            ]),
          );
          if (ids.value.some((id) => !found.has(id))) {
            return err({ code: 'product.not-found' } as const);
          }
          const defaultOf = await readTaxDefaults(deps, market);
          if (defaultOf === null) return err({ code: 'access.unavailable' } as const);
          const lines: TaxCorrectionLine[] = [];
          const skips: TaxCorrectionSkip[] = [];
          for (const productId of ids.value) {
            const { scope, sellerId, published } = found.get(productId)!;
            if (scope !== 'SELLER' || sellerId === null) {
              skips.push('product.seller-only');
              continue;
            }
            if (published === null) {
              skips.push('product.not-published');
              continue;
            }
            const categoryTaxCode =
              published.categoryId === null ? null : defaultOf(published.categoryId);
            const toTaxCode = chosen ?? categoryTaxCode;
            if (toTaxCode === null) skips.push('tax.no-category-value');
            else if (toTaxCode === published.taxCategoryCode) skips.push('tax.unchanged');
            else {
              lines.push({
                productId,
                sellerId,
                fromRevisionId: published.revisionId,
                fromTaxCode: published.taxCategoryCode,
                toTaxCode,
                categoryTaxCode,
              });
            }
          }
          const effect = {
            products: lines.length,
            groups: taxCorrectionGroups(lines),
            skipped: countSkips(skips),
            sellers: new Set(lines.map((line) => line.sellerId)).size,
            differ: lines.filter((line) => taxDiffers(line.toTaxCode, line.categoryTaxCode)).length,
            pending: lines.filter((line) => found.get(line.productId)!.pending).length,
          };
          if (lines.length === 0) return ok({ draft: null, ...effect });
          const now = deps.clock.now();
          const batch = {
            id: deps.ids.next<'ProductTaxCorrection'>(),
            reason,
            digest: taxCorrectionDigest(reason, lines),
            createdByAccountId: accountId,
            createdAt: now,
          };
          await deps.taxCorrections.add(
            market,
            batch,
            lines,
            now.subtract({ minutes: TAX_CORRECTION_DRAFT_MINUTES }),
          );
          return ok({
            draft: {
              id: batch.id,
              subject: taxCorrectionSubject({ ...batch, version: 1 }),
              expiresAt: batch.createdAt.add({ minutes: TAX_CORRECTION_DRAFT_MINUTES }).toString(),
            },
            ...effect,
          });
        },
      );
    } catch (error) {
      this.#logger.error({
        msg: 'catalog.product-tax-correction-draft-failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
  }
}
