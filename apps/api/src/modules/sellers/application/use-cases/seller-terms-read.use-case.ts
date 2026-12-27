import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import { SELLERS_SELLER_VIEW } from '../../contracts/permissions';
import type { SellerFileRepository } from '../ports/seller-file.repository';
import {
  termsRequestViewOf,
  type TermsRequestReadDependencies,
  type TermsRequestView,
} from '../terms-request/read-terms-request';

export interface SellerTermsReadDependencies extends TermsRequestReadDependencies {
  readonly files: Pick<SellerFileRepository, 'findById'>;
}

export interface SellerTermsView extends TermsRequestView {
  /** The last request was accepted; null: it was not, or the seller was never asked again. */
  readonly accepted: { readonly versionNo: number; readonly at: Temporal.Instant } | null;
}

export type SellerTermsReadFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'file.not-found' }
  | { readonly code: 'sellers.unavailable' };

/**
 * `sellers.seller-terms-read` (lawyer's answer 10): the same state for the admin's page of a seller, so
 * that support can say why nobody can buy from it. Clear fields only: no member is named.
 */
export class SellerTermsRead extends UseCase<
  { readonly sellerId: string },
  SellerTermsView,
  SellerTermsReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.seller-terms-read',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_VIEW.key] },
  };

  readonly #logger = new Logger('SellerTermsRead');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerTermsReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly sellerId: string },
  ): Promise<Result<SellerTermsView, SellerTermsReadFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const sellerId = parseId<'Seller'>(input.sellerId);
    if (!sellerId.ok) return err({ code: 'file.not-found' });
    const { market } = context;
    const { unitOfWork, files, termsRequests } = this.deps;
    try {
      const read = await unitOfWork.run(
        market,
        async () => {
          if ((await files.findById(market, sellerId.value)) === null) {
            return err({ code: 'file.not-found' as const });
          }
          return ok(await termsRequests.latestOf(market, sellerId.value));
        },
        { readOnly: true },
      );
      if (!read.ok) return read;
      const latest = read.value;
      return ok({
        ...(await termsRequestViewOf(this.deps, context, latest)),
        accepted:
          latest === null || latest.acceptedAt === null
            ? null
            : { versionNo: latest.versionNo, at: latest.acceptedAt },
      });
    } catch (error) {
      this.#logger.error({
        msg: 'sellers.seller-terms-read.failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'sellers.unavailable' });
    }
  }
}
