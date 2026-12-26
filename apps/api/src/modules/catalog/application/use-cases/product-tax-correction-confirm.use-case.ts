import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import {
  UseCase,
  type AccessDeclaration,
  type StepUpProofConsumer,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_TAX_CATEGORY_OVERRIDE } from '../../contracts/permissions';
import { CATALOG_TAX_CORRECTION_STEP_UP } from '../../contracts/step-up';
import { ProductTaxCorrectionConfirmedAudit } from '../../domain/audit';
import {
  TAX_CORRECTION_DRAFT_MINUTES,
  taxCorrectionSubject,
} from '../../domain/product-tax-correction';
import { closedInput } from '../categories/category-admin-views';
import { editorAccountOf } from '../categories/category-editor';
import { secondAdminMissing, spendTaxCode } from '../categories/category-tax-rules';
import type { ProductTaxCorrectionStore } from '../ports/product-tax-correction.store';
import type { TaxSecondAdmin } from '../ports/tax-second-admin';
import {
  taxCorrectionDigest,
  taxCorrectionIdOf,
  taxCorrectionView,
  type TaxCorrectionFailure,
  type TaxCorrectionView,
} from '../products/product-tax-corrections';

export interface ProductTaxCorrectionConfirmDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly taxCorrections: Pick<ProductTaxCorrectionStore, 'find' | 'items' | 'confirm'>;
  readonly secondAdmin: TaxSecondAdmin;
  readonly stepUp: StepUpProofConsumer;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

/**
 * `product-tax-correction.confirm` (ADR-0073 decision 10.1; tax section PR 1.6): hands the admin's
 * own prepared batch to the worker. One unit: the batch is a draft of this admin and not too old,
 * its content as stored still has the digest it was prepared with, it is queued at the version read,
 * the two-step code given for exactly this id, version and digest is spent, and
 * `catalog.product-tax-correction.confirmed` is recorded. The products change in the worker. Rule:
 * the protected key `catalog.tax-category.override`; refused in an acting-as session and while a
 * second admin is required.
 */
export class ProductTaxCorrectionConfirm extends UseCase<
  Record<string, unknown>,
  TaxCorrectionView,
  TaxCorrectionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.product-tax-correction-confirm',
    rule: { kind: 'permissions', allOf: [CATALOG_TAX_CATEGORY_OVERRIDE.key] },
  };

  readonly #logger = new Logger('ProductTaxCorrectionConfirm');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProductTaxCorrectionConfirmDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<TaxCorrectionView, TaxCorrectionFailure>> {
    const accountId = editorAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['correctionId']);
    if (!body.ok) return body;
    const id = taxCorrectionIdOf(body.value['correctionId']);
    if (!id.ok) return id;
    if (await secondAdminMissing(this.deps, context, accountId)) {
      return err({ code: 'tax.second-admin-no-step' });
    }
    try {
      return await this.#confirm(context, accountId, id.value);
    } catch (error) {
      this.#logger.error({
        msg: 'catalog.product-tax-correction-confirm-failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
  }

  #confirm(
    context: CallContext,
    accountId: Id<'Account'>,
    id: Id<'ProductTaxCorrection'>,
  ): Promise<Result<TaxCorrectionView, TaxCorrectionFailure>> {
    const { market } = context;
    const { deps } = this;
    return deps.unitOfWork.run<TaxCorrectionView, TaxCorrectionFailure>(market, async () => {
      const batch = await deps.taxCorrections.find(market, id);
      const now = deps.clock.now();
      const oldest = now.subtract({ minutes: TAX_CORRECTION_DRAFT_MINUTES });
      if (
        batch === null ||
        batch.state !== 'draft' ||
        batch.createdByAccountId !== accountId ||
        batch.createdAt.epochMilliseconds < oldest.epochMilliseconds
      ) {
        return err({ code: 'tax-correction.not-found' } as const);
      }
      const items = await deps.taxCorrections.items(market, id);
      // The code covers what is stored now, so what the worker will do is what the admin saw.
      const digest = taxCorrectionDigest(batch.reason, items);
      if (digest !== batch.digest) return err({ code: 'tax-correction.not-found' } as const);
      const spent = await spendTaxCode(
        deps,
        context,
        CATALOG_TAX_CORRECTION_STEP_UP,
        taxCorrectionSubject({ ...batch, digest }),
      );
      if (!spent.ok) return spent;
      // A second press finds no draft; the refusal takes its code back with the unit.
      if (!(await deps.taxCorrections.confirm(market, batch, now))) {
        return err({ code: 'tax-correction.not-found' } as const);
      }
      await deps.audit.record(
        context,
        ProductTaxCorrectionConfirmedAudit.entry(id, {
          after: {
            products: items.length,
            batchVersion: batch.version,
            reasonGiven: true,
            stepUpSessionId: spent.value.sessionId,
            stepUpVerifiedAt: spent.value.verifiedAt,
          },
        }),
      );
      return ok(taxCorrectionView({ id, state: 'queued' }, items));
    });
  }
}
