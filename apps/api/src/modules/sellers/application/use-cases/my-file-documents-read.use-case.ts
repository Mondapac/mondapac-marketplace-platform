import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_BUSINESS_IDENTITY_EDIT } from '../../contracts/permissions';
import { DETAILS_STATEMENT } from '../../domain/submission-agreement';
import type { DraftAccessDenied, SellersUnavailable } from '../draft/draft-support';
import type { SellerDocuments } from '../ports/seller-documents';

/** What the seller ticks before sending the application, each with the version on show. */
export interface MyFileDocuments {
  /** The published Seller terms; the page shows their text beside the tick. */
  readonly sellerTerms: { readonly versionNo: number; readonly publishedAt: Temporal.Instant };
  readonly licenceStatement: { readonly versionNo: number; readonly text: string };
  readonly detailsStatement: { readonly versionNo: number; readonly text: string };
}

export type MyFileDocumentsFailure =
  | DraftAccessDenied
  | SellersUnavailable
  /** No Seller terms are published, or they cannot be read now: nothing can be sent. */
  | { readonly code: 'terms.unavailable' };

/**
 * `my-file.documents-read` (VER-11; seller sign-up journey PR 0.5b): what the review step asks the
 * Seller Owner to agree to. Rule `permissions [sellers.business-identity.edit]`, allowed while not
 * approved; `legal` checks its own owner-only key as well.
 */
export class MyFileDocumentsRead extends UseCase<
  Record<string, never>,
  MyFileDocuments,
  MyFileDocumentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.my-file-documents-read',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_IDENTITY_EDIT.key] },
    whenSellerNotApproved: 'allow',
  };

  readonly #logger = new Logger('MyFileDocumentsRead');

  constructor(
    gate: UseCaseGate,
    private readonly deps: { readonly documents: SellerDocuments },
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<MyFileDocuments, MyFileDocumentsFailure>> {
    let current;
    try {
      current = await this.deps.documents.currentSellerDocuments(context);
    } catch (error) {
      this.#logger.error({
        msg: 'sellers.my-file-documents-read.failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'sellers.unavailable' });
    }
    if (!current.ok) {
      return err({
        code: current.error.code === 'terms.unavailable' ? 'terms.unavailable' : 'access.denied',
      });
    }
    const { sellerTerms, licenceStatement } = current.value;
    return ok({ sellerTerms, licenceStatement, detailsStatement: { ...DETAILS_STATEMENT } });
  }
}
